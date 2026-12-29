const express = require("express");
const crypto = require("node:crypto");
const { ObjectId } = require("mongodb");
const config = require("../config/env");
const { requireRole, verifyAuth } = require("../middleware/auth");
const { httpError } = require("../utils/httpError");
const {
  escapeRegExp,
  isObjectIdString,
  paginationMeta,
  parseEnum,
  parseOptionalString,
  parsePagination,
  parseRequiredString,
  singleQueryString,
} = require("../utils/validate");
const Order = require("../models/Order");
const Payment = require("../models/Payment");
const Listing = require("../models/Listing");
const { User } = require("../models/User");
const { createNotification } = require("../models/Notification");
const { isDuplicateKeyError } = require("../models/indexes");
const stripeService = require("../services/stripeService");

const router = express.Router();

function clientOrigin() {
  return (
    config.clientOrigins.find((origin) => !origin.includes("localhost")) ||
    config.clientOrigins[0] ||
    "http://localhost:3000"
  );
}

function orderPageUrl(orderId, paymentParam) {
  const base = `${clientOrigin()}/dashboard/user/orders`;
  return orderId ? `${base}/${orderId}?payment=${paymentParam}` : `${base}?payment=${paymentParam}`;
}

function toObjectIdOrString(id) {
  if (id === null || id === undefined) return null;
  return isObjectIdString(String(id)) ? new ObjectId(String(id)) : id;
}

async function notifySafely(args) {
  try {
    await createNotification(args);
  } catch (error) {
    console.error("Could not create notification:", error.message);
  }
}

function parseShippingAddress(body) {
  const shipping = body?.shippingAddress;
  if (!shipping || typeof shipping !== "object" || Array.isArray(shipping)) {
    throw httpError(400, "shippingAddress is required and must be an object.");
  }

  const fullName = parseRequiredString(shipping, "fullName", { min: 2, max: 80 });
  const phoneRaw = parseRequiredString(shipping, "phone", { min: 7, max: 20 });
  if (!/^[+0-9][0-9\s-]{6,19}$/.test(phoneRaw)) {
    throw httpError(400, "phone must be a valid phone number.");
  }
  const address = parseRequiredString(shipping, "address", { min: 5, max: 300 });
  const city = parseRequiredString(shipping, "city", { min: 2, max: 80 });
  const postalCode = parseOptionalString(shipping, "postalCode", { max: 20 });
  const country = parseOptionalString(shipping, "country", { max: 80 });

  return {
    fullName,
    phone: phoneRaw,
    address,
    city,
    postalCode: postalCode ? postalCode : null,
    country: country ? country : "Bangladesh",
  };
}

async function loadOrderOr404(id) {
  if (!isObjectIdString(id)) throw httpError(400, "Invalid order id.");
  const order = await Order.findById(id);
  if (!order) throw httpError(404, "Order not found.");
  return order;
}

function extractPaymentIntentId(session) {
  const intent = session?.payment_intent;
  if (!intent) return null;
  if (typeof intent === "string") return intent;
  return intent.id || null;
}

async function locateOrderForSession(session, queryOrderId) {
  const metaOrderId = session?.metadata?.orderId;
  const candidate = isObjectIdString(String(metaOrderId || ""))
    ? String(metaOrderId)
    : isObjectIdString(String(queryOrderId || ""))
      ? String(queryOrderId)
      : null;
  if (candidate) {
    const order = await Order.findById(candidate);
    if (order) return order;
  }
  if (session?.id) {
    const payment = await Payment.findByStripeSessionId(session.id);
    if (payment) return Order.findById(String(payment.orderId));
  }
  return null;
}

// ---------------------------------------------------------------------------
// Stripe callbacks (defined before /orders/:id on purpose)
// ---------------------------------------------------------------------------

// GET /api/orders/checkout/success?session_id=...&orderId=...
// Verifies the session with Stripe, then (idempotently) marks the
// payment paid, the order confirmed and the listing sold.
router.get("/orders/checkout/success", async (req, res) => {
  const queryOrderId = typeof req.query.orderId === "string" ? req.query.orderId : null;
  const fail = (orderId) => res.redirect(302, orderPageUrl(orderId, "failed"));
  const succeed = (orderId) => res.redirect(302, orderPageUrl(orderId, "success"));

  try {
    const sessionId = typeof req.query.session_id === "string" ? req.query.session_id : null;
    if (!sessionId) return fail(queryOrderId);

    let session;
    try {
      session = await stripeService.retrieveCheckoutSession(sessionId);
    } catch (error) {
      console.error("Could not retrieve Stripe checkout session:", error.message);
      return fail(queryOrderId);
    }
    if (!session) return fail(queryOrderId);

    const order = await locateOrderForSession(session, queryOrderId);
    if (!order) return fail(queryOrderId);

    const metaOrderId = session.metadata?.orderId;
    if (metaOrderId && String(metaOrderId) !== String(order._id)) {
      return fail(String(order._id));
    }

    const payment = await Payment.findByOrderId(String(order._id));
    if (!payment) return fail(String(order._id));

    // Idempotent: a repeat success call for an already-paid order is a no-op.
    if (payment.status === "paid") {
      return succeed(String(order._id));
    }
    if (
      order.status === "cancelled" ||
      order.status === "refunded" ||
      payment.status === "cancelled" ||
      payment.status === "refunded"
    ) {
      return fail(String(order._id));
    }

    if (session.payment_status !== "paid") {
      if (session.status === "expired" && order.status === "pending") {
        const now = new Date();
        await Payment.updateById(String(payment._id), { status: "cancelled" });
        await Order.updateById(String(order._id), { status: "cancelled", cancelledAt: now });
      }
      return fail(String(order._id));
    }

    const expectedAmount = Math.round(Number(order.amount) * 100);
    if (session.amount_total !== undefined && session.amount_total !== expectedAmount) {
      console.error(
        `Stripe amount mismatch for order ${order._id}: expected ${expectedAmount}, got ${session.amount_total}`
      );
      return fail(String(order._id));
    }
    if (session.currency && String(session.currency).toLowerCase() !== "bdt") {
      return fail(String(order._id));
    }

    // Claim the listing as sold for this order (atomic). If another
    // order already claimed it, refund this payment instead.
    const claimed = await Listing.claimAsSold(String(order.listingId), String(order._id));
    if (!claimed) {
      const listing = await Listing.findById(String(order.listingId));
      if (!listing || String(listing.soldOrderId) !== String(order._id)) {
        let refundId = null;
        try {
          const refund = await stripeService.createRefund(extractPaymentIntentId(session), {
            orderId: String(order._id),
          });
          refundId = refund.id || null;
        } catch (error) {
          console.error("Could not refund duplicate payment:", error.message);
        }
        const now = new Date();
        await Payment.updateById(String(payment._id), {
          status: "refunded",
          stripePaymentIntentId: extractPaymentIntentId(session),
          refundId,
          refundedAt: now,
        });
        await Order.updateById(String(order._id), { status: "cancelled", cancelledAt: now });
        await notifySafely({
          userId: order.buyerId,
          type: "payment_refunded",
          title: "Payment refunded — listing already sold",
          message: `Your payment for "${order.listingTitle}" was refunded because the listing had already been sold.`,
          listingId: order.listingId,
          orderId: order._id,
        });
        return fail(String(order._id));
      }
    }

    const paidAt = new Date();
    await Payment.updateById(String(payment._id), {
      status: "paid",
      stripeSessionId: session.id,
      stripePaymentIntentId: extractPaymentIntentId(session),
      paidAt,
    });
    await Order.updateById(String(order._id), { status: "confirmed", paidAt });

    await notifySafely({
      userId: order.buyerId,
      type: "payment_successful",
      title: "Payment successful",
      message: `Payment of BDT ${order.amount} for "${order.listingTitle}" succeeded. Transaction ${order.transactionId}.`,
      listingId: order.listingId,
      orderId: order._id,
    });

    return succeed(String(order._id));
  } catch (error) {
    console.error("Stripe success callback failed:", error.message);
    return fail(isObjectIdString(String(queryOrderId || "")) ? queryOrderId : null);
  }
});

// GET /api/orders/checkout/cancel?session_id=...&orderId=...
router.get("/orders/checkout/cancel", async (req, res) => {
  const queryOrderId = typeof req.query.orderId === "string" ? req.query.orderId : null;
  const sessionId = typeof req.query.session_id === "string" ? req.query.session_id : null;

  try {
    let session = null;
    if (sessionId) {
      try {
        session = await stripeService.retrieveCheckoutSession(sessionId);
      } catch {
        session = null;
      }
    }

    const order = await locateOrderForSession(session, queryOrderId);
    if (!order) {
      return res.redirect(302, orderPageUrl(null, "cancelled"));
    }

    const payment = await Payment.findByOrderId(String(order._id));
    if (payment?.status === "paid") {
      return res.redirect(302, orderPageUrl(String(order._id), "success"));
    }

    if (order.status === "pending") {
      const now = new Date();
      if (payment) {
        await Payment.updateById(String(payment._id), { status: "cancelled" });
      }
      await Order.updateById(String(order._id), { status: "cancelled", cancelledAt: now });
    }

    return res.redirect(302, orderPageUrl(String(order._id), "cancelled"));
  } catch (error) {
    console.error("Stripe cancel callback failed:", error.message);
    return res.redirect(302, orderPageUrl(queryOrderId, "cancelled"));
  }
});

// ---------------------------------------------------------------------------
// Create order + Stripe checkout session
// ---------------------------------------------------------------------------

async function createCheckout(req, res, next) {
  try {
    const body = req.body ?? {};
    const listingId = parseRequiredString(body, "listingId", { min: 1, max: 24 });
    if (!isObjectIdString(listingId)) {
      throw httpError(400, "listingId must be a valid MongoDB ObjectId.");
    }
    const shippingAddress = parseShippingAddress(body);

    const listing = await Listing.findById(listingId);
    if (!listing) throw httpError(404, "Listing not found.");
    if (String(listing.sellerId) === req.user.id) {
      throw httpError(403, "You cannot buy your own listing.");
    }
    if (listing.sold || listing.status === "sold") {
      throw httpError(409, "This listing has already been sold.");
    }
    if (listing.status !== "approved") {
      throw httpError(403, "This listing is not available for purchase.");
    }
    if (await Order.findPendingByListing(String(listing._id))) {
      throw httpError(409, "A checkout for this listing is already in progress.");
    }

    // Fail fast (before writing anything) when Stripe is not configured.
    stripeService.assertStripeConfigured();

    const seller = await User.findById(String(listing.sellerId));
    const transactionId = `txn_${crypto.randomBytes(16).toString("hex")}`;
    const amount = listing.price; // always read from the database

    const order = await Order.create({
      buyerId: new ObjectId(req.user.id),
      sellerId: toObjectIdOrString(listing.sellerId),
      listingId: listing._id,
      categoryId: listing.categoryId || null,
      listingTitle: listing.title,
      listingImage: listing.images?.[0] || null,
      buyerName: req.user.name || null,
      sellerName: seller?.name || null,
      amount,
      currency: "bdt",
      transactionId,
      paymentId: null,
      shippingAddress,
    });

    const payment = await Payment.create({
      orderId: order._id,
      buyerId: order.buyerId,
      sellerId: order.sellerId,
      listingId: order.listingId,
      listingTitle: order.listingTitle,
      amount,
      currency: "bdt",
      transactionId,
      stripeSessionId: null,
      stripePaymentIntentId: null,
      refundId: null,
    });

    const updatedOrder = await Order.updateById(String(order._id), {
      paymentId: payment._id,
    });

    const successUrl = `${config.serverUrl}/api/orders/checkout/success?session_id={CHECKOUT_SESSION_ID}&orderId=${order._id}`;
    const cancelUrl = `${config.serverUrl}/api/orders/checkout/cancel?session_id={CHECKOUT_SESSION_ID}&orderId=${order._id}`;

    let session;
    try {
      session = await stripeService.createCheckoutSession({
        order: updatedOrder,
        payment,
        listing,
        successUrl,
        cancelUrl,
      });
    } catch (error) {
      console.error("Stripe checkout session creation failed:", error.message);
      const now = new Date();
      await Payment.updateById(String(payment._id), { status: "failed" }).catch(() => {});
      await Order.updateById(String(order._id), { status: "cancelled", cancelledAt: now }).catch(() => {});
      throw httpError(502, "Could not start Stripe checkout. Please try again.");
    }

    const finalPayment = await Payment.updateById(String(payment._id), {
      stripeSessionId: session.id,
    });
    await Order.updateById(String(order._id), { stripeSessionId: session.id }).catch(() => {});

    await notifySafely({
      userId: order.sellerId,
      type: "order_created",
      title: "New order received",
      message: `You have a new order for "${order.listingTitle}" (BDT ${order.amount}). It is awaiting payment.`,
      listingId: order.listingId,
      orderId: order._id,
    });

    res.status(201).json({
      success: true,
      data: {
        order: Order.serializeOrder(updatedOrder),
        payment: Payment.serializePayment(finalPayment),
        url: session.url,
        sessionId: session.id,
        transactionId,
      },
    });
  } catch (error) {
    if (isDuplicateKeyError(error)) {
      return next(httpError(409, "A checkout for this listing is already in progress."));
    }
    return next(error);
  }
}
router.post("/orders/checkout", verifyAuth, createCheckout);
router.post("/orders", verifyAuth, createCheckout);

// ---------------------------------------------------------------------------
// Lists (buyer / seller / admin) — defined before /orders/:id
// ---------------------------------------------------------------------------

async function runOrderList(req, res, filter) {
  const pagination = parsePagination(req.query);
  const { docs, total } = await Order.listOrders(filter, pagination);
  res.status(200).json({
    success: true,
    data: docs.map(Order.serializeOrder),
    pagination: paginationMeta(total, pagination),
  });
}

function statusFilter(req) {
  const status = singleQueryString(req.query, "status", { max: 50 });
  return status ? parseEnum(status, "status", Order.ORDER_STATUSES) : undefined;
}

router.get("/orders/me", verifyAuth, async (req, res, next) => {
  try {
    const filter = { buyerId: new ObjectId(req.user.id) };
    const status = statusFilter(req);
    if (status) filter.status = status;
    await runOrderList(req, res, filter);
  } catch (error) {
    next(error);
  }
});

router.get("/orders/sales", verifyAuth, async (req, res, next) => {
  try {
    const filter = { sellerId: new ObjectId(req.user.id) };
    const status = statusFilter(req);
    if (status) filter.status = status;
    await runOrderList(req, res, filter);
  } catch (error) {
    next(error);
  }
});

router.get("/admin/orders", verifyAuth, requireRole("admin"), async (req, res, next) => {
  try {
    const filter = {};
    const status = statusFilter(req);
    if (status) filter.status = status;

    const search = singleQueryString(req.query, "search", { max: 200 });
    if (search) {
      const regex = new RegExp(escapeRegExp(search), "i");
      filter.$or = [{ listingTitle: regex }, { transactionId: regex }];
    }
    const buyerId = singleQueryString(req.query, "buyerId", { max: 50 });
    if (buyerId) {
      if (!isObjectIdString(buyerId)) throw httpError(400, "buyerId must be a valid MongoDB ObjectId.");
      filter.buyerId = new ObjectId(buyerId);
    }
    const sellerId = singleQueryString(req.query, "sellerId", { max: 50 });
    if (sellerId) {
      if (!isObjectIdString(sellerId)) throw httpError(400, "sellerId must be a valid MongoDB ObjectId.");
      filter.sellerId = new ObjectId(sellerId);
    }

    await runOrderList(req, res, filter);
  } catch (error) {
    next(error);
  }
});

router.get("/admin/transactions", verifyAuth, requireRole("admin"), async (req, res, next) => {
  try {
    const filter = {};
    const status = singleQueryString(req.query, "status", { max: 50 });
    if (status) filter.status = parseEnum(status, "status", Payment.PAYMENT_STATUSES);

    const search = singleQueryString(req.query, "search", { max: 200 });
    if (search) {
      const regex = new RegExp(escapeRegExp(search), "i");
      filter.$or = [
        { transactionId: regex },
        { stripeSessionId: regex },
        { stripePaymentIntentId: regex },
      ];
    }

    const pagination = parsePagination(req.query);
    const { docs, total } = await Payment.listPayments(filter, pagination);
    res.status(200).json({
      success: true,
      data: docs.map(Payment.serializePayment),
      pagination: paginationMeta(total, pagination),
    });
  } catch (error) {
    next(error);
  }
});

// ---------------------------------------------------------------------------
// Details + actions
// ---------------------------------------------------------------------------

router.get("/orders/:id", verifyAuth, async (req, res, next) => {
  try {
    const order = await loadOrderOr404(req.params.id);
    const isBuyer = String(order.buyerId) === req.user.id;
    const isSeller = String(order.sellerId) === req.user.id;
    const isAdmin = req.user.role === "admin";
    if (!isBuyer && !isSeller && !isAdmin) {
      throw httpError(403, "You can only view your own orders.");
    }
    const payment = await Payment.findByOrderId(String(order._id));
    res.status(200).json({
      success: true,
      data: {
        order: Order.serializeOrder(order),
        payment: payment ? Payment.serializePayment(payment) : null,
      },
    });
  } catch (error) {
    next(error);
  }
});

router.patch("/orders/:id/ship", verifyAuth, async (req, res, next) => {
  try {
    const order = await loadOrderOr404(req.params.id);
    if (String(order.sellerId) !== req.user.id) {
      throw httpError(403, "Only the seller can mark this order as shipped.");
    }
    if (order.status !== "confirmed") {
      throw httpError(409, `Only confirmed orders can be marked shipped (current status: ${order.status}).`);
    }
    const updated = await Order.updateById(String(order._id), {
      status: "shipped",
      shippedAt: new Date(),
    });
    res.status(200).json({ success: true, data: Order.serializeOrder(updated) });
  } catch (error) {
    next(error);
  }
});

router.patch("/orders/:id/deliver", verifyAuth, async (req, res, next) => {
  try {
    const order = await loadOrderOr404(req.params.id);
    if (String(order.buyerId) !== req.user.id) {
      throw httpError(403, "Only the buyer can mark this order as delivered.");
    }
    if (order.status !== "shipped") {
      throw httpError(409, `Only shipped orders can be marked delivered (current status: ${order.status}).`);
    }
    const updated = await Order.updateById(String(order._id), {
      status: "delivered",
      deliveredAt: new Date(),
    });
    res.status(200).json({ success: true, data: Order.serializeOrder(updated) });
  } catch (error) {
    next(error);
  }
});

router.patch("/orders/:id/cancel", verifyAuth, async (req, res, next) => {
  try {
    const order = await loadOrderOr404(req.params.id);
    if (String(order.buyerId) !== req.user.id) {
      throw httpError(403, "Only the buyer can cancel this order.");
    }
    if (order.status !== "pending") {
      throw httpError(409, `Only pending (unpaid) orders can be cancelled (current status: ${order.status}).`);
    }
    const now = new Date();
    const payment = await Payment.findByOrderId(String(order._id));
    if (payment && payment.status === "pending") {
      await Payment.updateById(String(payment._id), { status: "cancelled" });
    }
    const updated = await Order.updateById(String(order._id), {
      status: "cancelled",
      cancelledAt: now,
    });
    res.status(200).json({ success: true, data: Order.serializeOrder(updated) });
  } catch (error) {
    next(error);
  }
});

// PATCH /api/admin/orders/:id/refund — admin refund of a paid order.
router.patch("/admin/orders/:id/refund", verifyAuth, requireRole("admin"), async (req, res, next) => {
  try {
    const order = await loadOrderOr404(req.params.id);
    const payment = await Payment.findByOrderId(String(order._id));
    if (!payment || payment.status !== "paid") {
      throw httpError(409, "Only paid orders can be refunded.");
    }

    let refund;
    try {
      refund = await stripeService.createRefund(payment.stripePaymentIntentId || null, {
        orderId: String(order._id),
        transactionId: payment.transactionId,
      });
    } catch (error) {
      if (error.statusCode) throw error;
      console.error("Stripe refund failed:", error.message);
      throw httpError(502, "Could not process the Stripe refund.");
    }

    const now = new Date();
    const updatedPayment = await Payment.updateById(String(payment._id), {
      status: "refunded",
      refundId: refund.id || null,
      refundedAt: now,
    });
    const updatedOrder = await Order.updateById(String(order._id), {
      status: "refunded",
      refundedAt: now,
    });
    await Listing.clearSold(String(order.listingId), String(order._id));

    await notifySafely({
      userId: order.buyerId,
      type: "payment_refunded",
      title: "Payment refunded",
      message: `Your payment of BDT ${order.amount} for "${order.listingTitle}" was refunded. Transaction ${order.transactionId}.`,
      listingId: order.listingId,
      orderId: order._id,
    });
    await notifySafely({
      userId: order.sellerId,
      type: "order_refunded",
      title: "Order refunded by admin",
      message: `The order for "${order.listingTitle}" was refunded by an admin.`,
      listingId: order.listingId,
      orderId: order._id,
    });

    res.status(200).json({
      success: true,
      data: {
        order: Order.serializeOrder(updatedOrder),
        payment: Payment.serializePayment(updatedPayment),
      },
    });
  } catch (error) {
    next(error);
  }
});

module.exports = router;
