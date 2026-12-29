const express = require("express");
const { verifyAuth, requireRole } = require("../middleware/auth");
const { httpError } = require("../utils/httpError");
const {
  isObjectIdString,
  paginationMeta,
  parsePagination,
  parseRequiredString,
  singleQueryString,
} = require("../utils/validate");
const Review = require("../models/Review");
const Order = require("../models/Order");
const { isDuplicateKeyError } = require("../models/indexes");

const router = express.Router();

function parseRating(value) {
  const rating = typeof value === "string" && /^\d+$/.test(value.trim()) ? Number(value) : value;
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
    throw httpError(400, "rating must be an integer between 1 and 5.");
  }
  return rating;
}

async function runReviewList(req, res, filter) {
  const pagination = parsePagination(req.query);
  const { docs, total } = await Review.listReviews(filter, pagination);
  res.status(200).json({
    success: true,
    data: docs.map(Review.serializeReview),
    pagination: paginationMeta(total, pagination),
  });
}

// GET /api/reviews — public: latest reviews overall, or ?listingId= /
// ?sellerId= filtered (used by home testimonials + listing details)
router.get("/reviews", async (req, res, next) => {
  try {
    const filter = {};
    const listingId = singleQueryString(req.query, "listingId", { max: 50 });
    if (listingId) {
      if (!isObjectIdString(listingId)) throw httpError(400, "listingId must be a valid MongoDB ObjectId.");
      filter.listingId = Review.toObjectIdOrString(listingId);
    }
    const sellerId = singleQueryString(req.query, "sellerId", { max: 50 });
    if (sellerId) {
      if (!isObjectIdString(sellerId)) throw httpError(400, "sellerId must be a valid MongoDB ObjectId.");
      filter.sellerId = Review.toObjectIdOrString(sellerId);
    }
    await runReviewList(req, res, filter);
  } catch (error) {
    next(error);
  }
});

// GET /api/reviews/me — my reviews (buyer)
router.get("/reviews/me", verifyAuth, async (req, res, next) => {
  try {
    await runReviewList(req, res, { buyerId: Review.toObjectIdOrString(req.user.id) });
  } catch (error) {
    next(error);
  }
});

// GET /api/reviews/seller/:sellerId — public seller rating summary + reviews
router.get("/reviews/seller/:sellerId", async (req, res, next) => {
  try {
    if (!isObjectIdString(req.params.sellerId)) {
      throw httpError(400, "Invalid seller id.");
    }
    const pagination = parsePagination(req.query);
    const { docs, total } = await Review.listReviews(
      { sellerId: Review.toObjectIdOrString(req.params.sellerId) },
      pagination
    );
    const rating = await Review.getSellerRating(req.params.sellerId);
    res.status(200).json({
      success: true,
      data: {
        sellerId: req.params.sellerId,
        averageRating: rating.averageRating,
        count: rating.count,
        reviews: docs.map(Review.serializeReview),
      },
      pagination: paginationMeta(total, pagination),
    });
  } catch (error) {
    next(error);
  }
});

// POST /api/reviews — buyer of a delivered order, once per order.
// Body: { orderId, rating (1-5), comment }
router.post("/reviews", verifyAuth, async (req, res, next) => {
  try {
    const body = req.body ?? {};
    const orderId = parseRequiredString(body, "orderId", { min: 1, max: 24 });
    if (!isObjectIdString(orderId)) {
      throw httpError(400, "orderId must be a valid MongoDB ObjectId.");
    }
    const rating = parseRating(body.rating);
    const comment = parseRequiredString(body, "comment", { min: 1, max: 1000 });

    const order = await Order.findById(orderId);
    if (!order) throw httpError(404, "Order not found.");
    if (String(order.buyerId) !== req.user.id) {
      throw httpError(403, "Only the buyer of this order can review it.");
    }
    if (order.status !== "delivered") {
      throw httpError(409, "You can only review a delivered order.");
    }
    if (await Review.findByOrderId(orderId)) {
      throw httpError(409, "You have already reviewed this order.");
    }

    const review = await Review.create({
      listingId: order.listingId,
      orderId: order._id,
      buyerId: order.buyerId,
      buyerName: req.user.name || null,
      sellerId: order.sellerId,
      rating,
      comment,
    });

    res.status(201).json({ success: true, data: Review.serializeReview(review) });
  } catch (error) {
    if (isDuplicateKeyError(error)) {
      return next(httpError(409, "You have already reviewed this order."));
    }
    return next(error);
  }
});

// DELETE /api/reviews/:id — admin only (moderation)
router.delete("/reviews/:id", verifyAuth, requireRole("admin"), async (req, res, next) => {
  try {
    if (!isObjectIdString(req.params.id)) {
      throw httpError(400, "Invalid review id.");
    }
    const review = await Review.findById(req.params.id);
    if (!review) throw httpError(404, "Review not found.");
    await Review.deleteById(req.params.id);
    res.status(200).json({
      success: true,
      message: "Review removed.",
      data: { id: String(review._id) },
    });
  } catch (error) {
    next(error);
  }
});

module.exports = router;
