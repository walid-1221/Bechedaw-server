const express = require("express");
const { verifyAuth, requireRole } = require("../middleware/auth");
const { httpError } = require("../utils/httpError");
const {
  escapeRegExp,
  hasOwn,
  isObjectIdString,
  paginationMeta,
  parseEnum,
  parseOptionalString,
  parseOptionalUrl,
  parsePagination,
  parseRequiredString,
  singleQueryString,
} = require("../utils/validate");
const SellerApplication = require("../models/SellerApplication");
const Order = require("../models/Order");
const Listing = require("../models/Listing");
const { User, toObjectIdOrString, toPublicUser } = require("../models/User");
const { createNotification } = require("../models/Notification");
const { isDuplicateKeyError } = require("../models/indexes");

const router = express.Router();
const adminOnly = [verifyAuth, requireRole("admin")];

function parseReason(body) {
  const raw = hasOwn(body ?? {}, "reason")
    ? body.reason
    : hasOwn(body ?? {}, "rejectionReason")
      ? body.rejectionReason
      : undefined;
  if (raw === undefined) return null;
  const reason = parseOptionalString({ reason: raw }, "reason", { max: 500 });
  return reason ? reason : null;
}

function parseTargetUserId(value) {
  if (!isObjectIdString(value)) {
    throw httpError(400, "Invalid user id.");
  }
  return value;
}

async function loadTargetUserOr404(userId) {
  const user = await User.findById(userId);
  if (!user) throw httpError(404, "User not found.");
  return user;
}

/** Seller decisions always keep/store the reviewing admin + timestamp. */
function reviewFields(adminUserId) {
  return {
    sellerReviewedBy: toObjectIdOrString(adminUserId),
    sellerReviewedAt: new Date(),
  };
}

// POST /api/seller-applications — logged-in user submits an application
router.post("/seller-applications", verifyAuth, async (req, res, next) => {
  try {
    const body = req.body ?? {};
    const businessName = parseRequiredString(body, "businessName", { min: 2, max: 120 });
    const businessDescription = parseRequiredString(body, "businessDescription", {
      min: 10,
      max: 2000,
    });

    const documentField = ["documentImage", "nidImage", "documentUrl", "image"].find(
      (field) => hasOwn(body, field) && body[field] !== undefined && body[field] !== null && body[field] !== ""
    );
    if (!documentField) {
      throw httpError(
        400,
        "documentImage is required and must be a valid http(s) URL (NID/document image)."
      );
    }
    const documentImage = parseOptionalUrl(body[documentField], "documentImage");

    if (req.user.role === "seller" && req.user.sellerStatus === "approved") {
      throw httpError(409, "You are already an approved seller.");
    }
    if (await SellerApplication.findPendingByUserId(req.user.id)) {
      throw httpError(409, "You already have a pending seller application.");
    }

    const application = await SellerApplication.create({
      userId: toObjectIdOrString(req.user.id),
      businessName,
      businessDescription,
      documentImage,
    });

    res.status(201).json({
      success: true,
      data: SellerApplication.serializeApplication(application),
    });
  } catch (error) {
    next(
      isDuplicateKeyError(error)
        ? httpError(409, "You already have a pending seller application.")
        : error
    );
  }
});

// GET /api/seller-applications/me — own applications (latest first)
router.get("/seller-applications/me", verifyAuth, async (req, res, next) => {
  try {
    const applications = await SellerApplication.listOwn(req.user.id);
    res.status(200).json({
      success: true,
      data: applications.length > 0 ? SellerApplication.serializeApplication(applications[0]) : null,
      applications: applications.map(SellerApplication.serializeApplication),
    });
  } catch (error) {
    next(error);
  }
});

// GET /api/seller-applications — admin list (optional status/userId filters)
router.get("/seller-applications", ...adminOnly, async (req, res, next) => {
  try {
    const filter = {};
    const status = singleQueryString(req.query, "status", { max: 50 });
    if (status) {
      filter.status = parseEnum(status, "status", SellerApplication.APPLICATION_STATUSES);
    }
    const userId = singleQueryString(req.query, "userId", { max: 50 });
    if (userId) {
      if (!isObjectIdString(userId)) throw httpError(400, "userId must be a valid MongoDB ObjectId.");
      filter.userId = toObjectIdOrString(userId);
    }

    const pagination = parsePagination(req.query);
    const { docs, total } = await SellerApplication.listAll(filter, pagination);
    res.status(200).json({
      success: true,
      data: docs.map(SellerApplication.serializeApplication),
      pagination: paginationMeta(total, pagination),
    });
  } catch (error) {
    next(error);
  }
});

// GET /api/seller-applications/:id — owner or admin
router.get("/seller-applications/:id", verifyAuth, async (req, res, next) => {
  try {
    if (!isObjectIdString(req.params.id)) throw httpError(400, "Invalid application id.");
    const application = await SellerApplication.findById(req.params.id);
    if (!application) throw httpError(404, "Seller application not found.");
    if (req.user.role !== "admin" && String(application.userId) !== req.user.id) {
      throw httpError(403, "You can only view your own seller applications.");
    }
    res.status(200).json({
      success: true,
      data: SellerApplication.serializeApplication(application),
    });
  } catch (error) {
    next(error);
  }
});

/** Shared approve/reject flow for a pending application. */
async function decideApplication(req, status) {
  const application = await SellerApplication.findById(req.params.id);
  if (!isObjectIdString(req.params.id)) throw httpError(400, "Invalid application id.");
  if (!application) throw httpError(404, "Seller application not found.");
  if (application.status !== "pending") {
    throw httpError(409, "This seller application has already been reviewed.");
  }

  const targetUser = await loadTargetUserOr404(String(application.userId));
  const reason = status === "rejected" ? parseReason(req.body) : null;

  const updated = await SellerApplication.updateById(String(application._id), {
    status,
    reviewedBy: toObjectIdOrString(req.user.id),
    reviewedAt: new Date(),
    rejectionReason: status === "rejected" ? reason : null,
  });

  if (status === "approved") {
    await User.updateById(String(targetUser._id), {
      role: "seller",
      sellerStatus: "approved",
      ...reviewFields(req.user.id),
    });
    await createNotification({
      userId: targetUser._id,
      type: "seller_application_approved",
      title: "Seller application approved",
      message: `Your seller application for "${application.businessName}" was approved. You can now create listings.`,
      applicationId: application._id,
    });
  } else {
    // Reject keeps a buyer a buyer (and returns a merely-pending
    // registered seller to buyer); an approved seller is never demoted here.
    const shouldDemote =
      targetUser.role === "user" ||
      (targetUser.role === "seller" && targetUser.sellerStatus === "pending");
    if (shouldDemote) {
      await User.updateById(String(targetUser._id), {
        role: "user",
        sellerStatus: null,
        ...reviewFields(req.user.id),
      });
    }
    await createNotification({
      userId: targetUser._id,
      type: "seller_application_rejected",
      title: "Seller application rejected",
      message:
        `Your seller application for "${application.businessName}" was rejected.` +
        (reason ? ` Reason: ${reason}` : ""),
      applicationId: application._id,
    });
  }

  return updated;
}

// PATCH /api/seller-applications/:id/approve — admin
router.patch("/seller-applications/:id/approve", ...adminOnly, async (req, res, next) => {
  try {
    const updated = await decideApplication(req, "approved");
    res.status(200).json({
      success: true,
      data: SellerApplication.serializeApplication(updated),
    });
  } catch (error) {
    next(error);
  }
});

// PATCH /api/seller-applications/:id/reject — admin (optional {reason})
router.patch("/seller-applications/:id/reject", ...adminOnly, async (req, res, next) => {
  try {
    const updated = await decideApplication(req, "rejected");
    res.status(200).json({
      success: true,
      data: SellerApplication.serializeApplication(updated),
    });
  } catch (error) {
    next(error);
  }
});

// GET /api/admin/users — admin user list for seller management
// (search by name/email, filter by role/sellerStatus, paginated)
router.get("/admin/users", ...adminOnly, async (req, res, next) => {
  try {
    const filter = {};
    const search = singleQueryString(req.query, "search", { max: 200 });
    if (search) {
      const regex = new RegExp(escapeRegExp(search), "i");
      filter.$or = [{ name: regex }, { email: regex }];
    }
    const role = singleQueryString(req.query, "role", { max: 50 });
    if (role) filter.role = parseEnum(role, "role", ["user", "seller", "admin"]);
    const sellerStatus = singleQueryString(req.query, "sellerStatus", { max: 50 });
    if (sellerStatus) {
      filter.sellerStatus = parseEnum(sellerStatus, "sellerStatus", ["pending", "approved", "rejected"]);
    }

    const pagination = parsePagination(req.query);
    const { docs, total } = await User.listUsers(filter, pagination);
    res.status(200).json({
      success: true,
      data: docs.map(toPublicUser),
      pagination: paginationMeta(total, pagination),
    });
  } catch (error) {
    next(error);
  }
});

// GET /api/admin/users/:userId — user details with activity stats + recent orders
router.get("/admin/users/:userId", ...adminOnly, async (req, res, next) => {
  try {
    const userId = parseTargetUserId(req.params.userId);
    const targetUser = await loadTargetUserOr404(userId);
    const objectId = toObjectIdOrString(userId);

    const [buyerOrders, salesOrders, listingsCount, applicationsCount, recentBuyer, recentSeller] =
      await Promise.all([
        Order.collection().countDocuments({ buyerId: objectId }),
        Order.collection().countDocuments({ sellerId: objectId }),
        Listing.collection().countDocuments({ sellerId: objectId }),
        SellerApplication.collection().countDocuments({ userId: objectId }),
        Order.listOrders({ buyerId: objectId }, { skip: 0, limit: 5 }),
        Order.listOrders({ sellerId: objectId }, { skip: 0, limit: 5 }),
      ]);

    res.status(200).json({
      success: true,
      data: {
        user: toPublicUser(targetUser),
        stats: {
          buyerOrders,
          salesOrders,
          listings: listingsCount,
          applications: applicationsCount,
        },
        recentBuyerOrders: recentBuyer.docs.map(Order.serializeOrder),
        recentSellerOrders: recentSeller.docs.map(Order.serializeOrder),
      },
    });
  } catch (error) {
    next(error);
  }
});

// PATCH /api/admin/users/:userId/ban — ban a user (optional {reason})
router.patch("/admin/users/:userId/ban", ...adminOnly, async (req, res, next) => {
  try {
    const userId = parseTargetUserId(req.params.userId);
    const targetUser = await loadTargetUserOr404(userId);
    if (String(targetUser._id) === req.user.id) {
      throw httpError(409, "You cannot ban your own account.");
    }
    const reason = parseReason(req.body);
    const updated = await User.updateById(userId, {
      isBanned: true,
      banReason: reason,
      banExpires: null,
    });
    await createNotification({
      userId: targetUser._id,
      type: "account_banned",
      title: "Your account was banned",
      message:
        "Your Bechedaw.com account has been banned by an admin." +
        (reason ? ` Reason: ${reason}` : ""),
    }).catch(() => {});
    res.status(200).json({ success: true, data: toPublicUser(updated) });
  } catch (error) {
    next(error);
  }
});

// PATCH /api/admin/users/:userId/unban — lift a ban
router.patch("/admin/users/:userId/unban", ...adminOnly, async (req, res, next) => {
  try {
    const userId = parseTargetUserId(req.params.userId);
    const targetUser = await loadTargetUserOr404(userId);
    const updated = await User.updateById(userId, {
      isBanned: false,
      banReason: null,
      banExpires: null,
    });
    await createNotification({
      userId: targetUser._id,
      type: "account_unbanned",
      title: "Your account ban was lifted",
      message: "Your Bechedaw.com account is active again. Welcome back!",
    }).catch(() => {});
    res.status(200).json({ success: true, data: toPublicUser(updated) });
  } catch (error) {
    next(error);
  }
});

// PATCH /api/admin/sellers/:userId/suspend — suspend a seller (optional {reason})
router.patch("/admin/sellers/:userId/suspend", ...adminOnly, async (req, res, next) => {
  try {
    const userId = parseTargetUserId(req.params.userId);
    const targetUser = await loadTargetUserOr404(userId);
    if (targetUser.role !== "seller") {
      throw httpError(409, "This user is not a seller.");
    }
    if (targetUser.sellerSuspended) {
      throw httpError(409, "This seller is already suspended.");
    }
    const reason = parseReason(req.body);
    const updated = await User.updateById(userId, {
      sellerSuspended: true,
      sellerSuspendedReason: reason,
      sellerSuspendedAt: new Date(),
    });
    await createNotification({
      userId: targetUser._id,
      type: "seller_suspended",
      title: "Your seller account was suspended",
      message:
        "Your seller account has been suspended. You cannot create or edit listings while suspended." +
        (reason ? ` Reason: ${reason}` : ""),
    }).catch(() => {});
    res.status(200).json({ success: true, data: toPublicUser(updated) });
  } catch (error) {
    next(error);
  }
});

// PATCH /api/admin/sellers/:userId/unsuspend — lift a seller suspension
router.patch("/admin/sellers/:userId/unsuspend", ...adminOnly, async (req, res, next) => {
  try {
    const userId = parseTargetUserId(req.params.userId);
    const targetUser = await loadTargetUserOr404(userId);
    if (targetUser.role !== "seller") {
      throw httpError(409, "This user is not a seller.");
    }
    if (!targetUser.sellerSuspended) {
      throw httpError(409, "This seller is not suspended.");
    }
    const updated = await User.updateById(userId, {
      sellerSuspended: false,
      sellerSuspendedReason: null,
      sellerSuspendedAt: null,
    });
    await createNotification({
      userId: targetUser._id,
      type: "seller_unsuspended",
      title: "Your seller account was reinstated",
      message: "Your seller suspension has been lifted. You can create listings again.",
    }).catch(() => {});
    res.status(200).json({ success: true, data: toPublicUser(updated) });
  } catch (error) {
    next(error);
  }
});

async function loadSellerOr409(userId) {
  const targetUser = await loadTargetUserOr404(userId);
  if (targetUser.role !== "seller") {
    throw httpError(409, "This user is not a seller.");
  }
  return targetUser;
}

// GET /api/admin/sellers/:userId/listings — a seller's listings (all statuses)
router.get("/admin/sellers/:userId/listings", ...adminOnly, async (req, res, next) => {
  try {
    const userId = parseTargetUserId(req.params.userId);
    await loadSellerOr409(userId);

    const filter = { sellerId: toObjectIdOrString(userId) };
    const status = singleQueryString(req.query, "status", { max: 50 });
    if (status) filter.status = parseEnum(status, "status", Listing.LISTING_STATUSES);

    const pagination = parsePagination(req.query);
    const { docs, total } = await Listing.listListings(filter, { createdAt: -1 }, pagination);
    res.status(200).json({
      success: true,
      data: docs.map(Listing.serializeListing),
      pagination: paginationMeta(total, pagination),
    });
  } catch (error) {
    next(error);
  }
});

// GET /api/admin/sellers/:userId/sales — a seller's orders (all statuses)
router.get("/admin/sellers/:userId/sales", ...adminOnly, async (req, res, next) => {
  try {
    const userId = parseTargetUserId(req.params.userId);
    await loadSellerOr409(userId);

    const filter = { sellerId: toObjectIdOrString(userId) };
    const status = singleQueryString(req.query, "status", { max: 50 });
    if (status) filter.status = parseEnum(status, "status", Order.ORDER_STATUSES);

    const pagination = parsePagination(req.query);
    const { docs, total } = await Order.listOrders(filter, pagination);
    res.status(200).json({
      success: true,
      data: docs.map(Order.serializeOrder),
      pagination: paginationMeta(total, pagination),
    });
  } catch (error) {
    next(error);
  }
});

// PATCH /api/admin/sellers/:userId/approve — approve a seller who
// registered with Sell (role seller, sellerStatus pending)
router.patch("/admin/sellers/:userId/approve", ...adminOnly, async (req, res, next) => {
  try {
    const userId = parseTargetUserId(req.params.userId);
    const targetUser = await loadTargetUserOr404(userId);

    if (targetUser.role === "seller" && targetUser.sellerStatus === "approved") {
      throw httpError(409, "This user is already an approved seller.");
    }
    if (!(targetUser.role === "seller" && targetUser.sellerStatus === "pending")) {
      throw httpError(409, "This user is not a pending seller.");
    }

    const resolved = await SellerApplication.resolvePendingForUser(userId, "approved", req.user.id);
    const updated = await User.updateById(userId, {
      sellerStatus: "approved",
      ...reviewFields(req.user.id),
    });

    await createNotification({
      userId: targetUser._id,
      type: "seller_approved",
      title: "Seller account approved",
      message: "Your seller account was approved. You can now create listings.",
      applicationId: resolved?._id || null,
    });

    res.status(200).json({ success: true, data: toPublicUser(updated) });
  } catch (error) {
    next(error);
  }
});

// PATCH /api/admin/sellers/:userId/reject — reject a pending seller
// (returns them to role user)
router.patch("/admin/sellers/:userId/reject", ...adminOnly, async (req, res, next) => {
  try {
    const userId = parseTargetUserId(req.params.userId);
    const targetUser = await loadTargetUserOr404(userId);

    if (!(targetUser.role === "seller" && targetUser.sellerStatus === "pending")) {
      throw httpError(409, "This user is not a pending seller.");
    }

    const reason = parseReason(req.body);
    const resolved = await SellerApplication.resolvePendingForUser(userId, "rejected", req.user.id, {
      rejectionReason: reason,
    });
    const updated = await User.updateById(userId, {
      role: "user",
      sellerStatus: null,
      ...reviewFields(req.user.id),
    });

    await createNotification({
      userId: targetUser._id,
      type: "seller_rejected",
      title: "Seller account rejected",
      message:
        "Your seller account was rejected, so you now have a buyer account." +
        (reason ? ` Reason: ${reason}` : ""),
      applicationId: resolved?._id || null,
    });

    res.status(200).json({ success: true, data: toPublicUser(updated) });
  } catch (error) {
    next(error);
  }
});

// PATCH /api/admin/users/:userId/promote-to-seller — promote any user
// (except an admin, and except someone already an approved seller)
// directly to an approved seller.
router.patch("/admin/users/:userId/promote-to-seller", ...adminOnly, async (req, res, next) => {
  try {
    const userId = parseTargetUserId(req.params.userId);
    const targetUser = await loadTargetUserOr404(userId);

    if (targetUser.role === "admin") {
      throw httpError(409, "An admin cannot be promoted/demoted to seller.");
    }
    if (targetUser.role === "seller" && targetUser.sellerStatus === "approved") {
      throw httpError(409, "This user is already an approved seller.");
    }

    const resolved = await SellerApplication.resolvePendingForUser(userId, "approved", req.user.id);
    const updated = await User.updateById(userId, {
      role: "seller",
      sellerStatus: "approved",
      ...reviewFields(req.user.id),
    });

    await createNotification({
      userId: targetUser._id,
      type: "promoted_to_seller",
      title: "You are now a seller",
      message: "An admin promoted your account to an approved seller. You can now create listings.",
      applicationId: resolved?._id || null,
    });

    res.status(200).json({ success: true, data: toPublicUser(updated) });
  } catch (error) {
    next(error);
  }
});

module.exports = router;
