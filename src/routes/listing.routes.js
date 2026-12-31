const express = require("express");
const { ObjectId } = require("mongodb");
const {
  optionalAuth,
  requireApprovedSeller,
  requireRole,
  verifyAuth,
} = require("../middleware/auth");
const { httpError } = require("../utils/httpError");
const {
  escapeRegExp,
  hasOwn,
  isObjectIdString,
  paginationMeta,
  parseEnum,
  parseImages,
  parseOptionalUrl,
  parsePagination,
  parsePrice,
  parsePriceBound,
  parseRequiredString,
  singleQueryString,
} = require("../utils/validate");
const Category = require("../models/Category");
const Listing = require("../models/Listing");
const Review = require("../models/Review");
const { createNotification } = require("../models/Notification");

const router = express.Router();

const SORTS = {
  newest: { createdAt: -1 },
  new: { createdAt: -1 },
  "created-desc": { createdAt: -1 },
  oldest: { createdAt: 1 },
  "created-asc": { createdAt: 1 },
  "price-asc": { price: 1, createdAt: -1 },
  price_asc: { price: 1, createdAt: -1 },
  "price:asc": { price: 1, createdAt: -1 },
  "low-to-high": { price: 1, createdAt: -1 },
  "price-desc": { price: -1, createdAt: -1 },
  price_desc: { price: -1, createdAt: -1 },
  "price:desc": { price: -1, createdAt: -1 },
  "high-to-low": { price: -1, createdAt: -1 },
  views: { views: -1, createdAt: -1 },
  "views-desc": { views: -1, createdAt: -1 },
  "most-viewed": { views: -1, createdAt: -1 },
};

function parseSort(query) {
  const raw = singleQueryString(query, "sort", { max: 50 }) || "newest";
  const sort = SORTS[raw.toLowerCase()];
  if (!sort) {
    throw httpError(
      400,
      "sort must be one of: price-asc, price-desc, newest, oldest, views."
    );
  }
  return sort;
}

function parseListingBody(body, { partial }) {
  const data = {};

  if (!partial || hasOwn(body, "title")) {
    data.title = parseRequiredString(body, "title", { min: 3, max: 120 });
  }
  if (!partial || hasOwn(body, "description")) {
    data.description = parseRequiredString(body, "description", { min: 10, max: 5000 });
  }
  if (!partial || hasOwn(body, "price")) {
    data.price = parsePrice(body?.price, "price");
  }
  if (!partial || hasOwn(body, "categoryId")) {
    const categoryId = parseRequiredString(body, "categoryId", { min: 1, max: 24 });
    if (!isObjectIdString(categoryId)) {
      throw httpError(400, "categoryId must be a valid MongoDB ObjectId.");
    }
    data.categoryId = new ObjectId(categoryId);
  }
  if (!partial || hasOwn(body, "condition")) {
    data.condition = parseEnum(body?.condition, "condition", Listing.LISTING_CONDITIONS);
  }
  if (!partial || hasOwn(body, "location")) {
    data.location = parseRequiredString(body, "location", { min: 2, max: 120 });
  }
  if (hasOwn(body, "images")) {
    data.images = parseImages(body.images);
  } else if (hasOwn(body, "image")) {
    // Convenience alias: a single image URL.
    data.images =
      body.image === null || body.image === "" ? [] : [parseOptionalUrl(body.image, "image")];
  } else if (!partial) {
    data.images = [];
  }

  return data;
}

async function assertCategoryExists(categoryId) {
  const category = await Category.findById(String(categoryId));
  if (!category) {
    throw httpError(400, "categoryId does not refer to an existing category.");
  }
  return category;
}

async function buildListQuery(query, { baseFilter = {}, allowStatus = false, allowSeller = false } = {}) {
  const filter = { ...baseFilter };

  const search =
    singleQueryString(query, "search", { max: 200 }) ||
    singleQueryString(query, "q", { max: 200 });
  if (search) {
    const regex = new RegExp(escapeRegExp(search), "i");
    filter.$or = [{ title: regex }, { description: regex }];
  }

  const categoryValue =
    singleQueryString(query, "categoryId", { max: 100 }) ||
    singleQueryString(query, "category", { max: 100 }) ||
    singleQueryString(query, "categorySlug", { max: 100 });
  if (categoryValue) {
    const category = await Category.findByIdOrSlug(categoryValue);
    if (!category) {
      // Unknown category filter: a valid empty result, not an error.
      filter._id = { $in: [] };
    } else {
      filter.categoryId = category._id;
    }
  }

  const condition = singleQueryString(query, "condition", { max: 50 });
  if (condition) {
    filter.condition = parseEnum(condition, "condition", Listing.LISTING_CONDITIONS);
  }

  const location = singleQueryString(query, "location", { max: 120 });
  if (location) {
    filter.location = new RegExp(escapeRegExp(location), "i");
  }

  const minPriceRaw = singleQueryString(query, "minPrice", { max: 50 });
  const maxPriceRaw = singleQueryString(query, "maxPrice", { max: 50 });
  const priceFilter = {};
  if (minPriceRaw !== undefined) priceFilter.$gte = parsePriceBound(minPriceRaw, "minPrice");
  if (maxPriceRaw !== undefined) priceFilter.$lte = parsePriceBound(maxPriceRaw, "maxPrice");
  if (
    priceFilter.$gte !== undefined &&
    priceFilter.$lte !== undefined &&
    priceFilter.$gte > priceFilter.$lte
  ) {
    throw httpError(400, "minPrice must not be greater than maxPrice.");
  }
  if (Object.keys(priceFilter).length > 0) filter.price = priceFilter;

  if (allowStatus) {
    const status = singleQueryString(query, "status", { max: 50 });
    if (status) filter.status = parseEnum(status, "status", Listing.LISTING_STATUSES);
  }

  if (allowSeller) {
    const sellerId = singleQueryString(query, "sellerId", { max: 50 });
    if (sellerId) {
      if (!isObjectIdString(sellerId)) {
        throw httpError(400, "sellerId must be a valid MongoDB ObjectId.");
      }
      filter.sellerId = new ObjectId(sellerId);
    }
  }

  return {
    filter,
    sort: parseSort(query),
    pagination: parsePagination(query),
  };
}

async function runList(req, res, options) {
  const { filter, sort, pagination } = await buildListQuery(req.query, options);
  const { docs, total } = await Listing.listListings(filter, sort, pagination);
  res.status(200).json({
    success: true,
    data: docs.map((doc) =>
      Listing.serializeListing(doc, { includeSellerId: options.includeSellerId !== false })
    ),
    pagination: paginationMeta(total, pagination),
  });
}

async function loadListingOr404(id) {
  if (!isObjectIdString(id)) {
    throw httpError(400, "Invalid listing id.");
  }
  const listing = await Listing.findById(id);
  if (!listing) throw httpError(404, "Listing not found.");
  return listing;
}

function assertOwner(listing, user) {
  if (String(listing.sellerId) !== user.id) {
    throw httpError(403, "You can only modify your own listings.");
  }
}

// GET /api/my-listings and GET /api/listings/my — own listings, all statuses
async function myListings(req, res, next) {
  try {
    await runList(req, res, {
      baseFilter: { sellerId: new ObjectId(req.user.id) },
      allowStatus: true,
    });
  } catch (error) {
    next(error);
  }
}
router.get("/my-listings", verifyAuth, myListings);
router.get("/listings/my", verifyAuth, myListings);

// GET /api/admin/listings and GET /api/listings/admin — all listings, all statuses
async function adminListings(req, res, next) {
  try {
    await runList(req, res, { allowStatus: true, allowSeller: true });
  } catch (error) {
    next(error);
  }
}
router.get("/admin/listings", verifyAuth, requireRole("admin"), adminListings);
router.get("/listings/admin", verifyAuth, requireRole("admin"), adminListings);

// POST /api/listings — approved sellers only; sellerId/status/featured/views are server-set
router.post("/listings", verifyAuth, requireApprovedSeller, async (req, res, next) => {
  try {
    const data = parseListingBody(req.body ?? {}, { partial: false });
    await assertCategoryExists(data.categoryId);

    const listing = await Listing.create({
      ...data,
      // Taken from the verified token's user, never from the request body.
      sellerId: new ObjectId(req.user.id),
      status: "pending",
      isFeatured: false,
      views: 0,
      sold: false,
      soldAt: null,
      soldOrderId: null,
    });

    res.status(201).json({ success: true, data: Listing.serializeListing(listing) });
  } catch (error) {
    next(error);
  }
});

// GET /api/listings — public: approved and not sold, search/filter/sort/pagination
router.get("/listings", async (req, res, next) => {
  try {
    const baseFilter = { status: "approved", sold: { $ne: true } };
if (req.query.featured === "true") baseFilter.isFeatured = true;
// Public anonymous list: never expose seller account ids.
await runList(req, res, { baseFilter, includeSellerId: false });
  } catch (error) {
    next(error);
  }
});

// GET /api/listings/:id — public details (approved only, counts a view);
// the owner or an admin may also preview a pending/rejected listing.
router.get("/listings/:id", optionalAuth, async (req, res, next) => {
  try {
    const listing = await loadListingOr404(req.params.id);
    const isOwner = req.user && req.user.id === String(listing.sellerId);
    const isAdmin = req.user && req.user.role === "admin";

    if (listing.status !== "approved" && !isOwner && !isAdmin) {
      throw httpError(404, "Listing not found.");
    }
    if (listing.sold && !isOwner && !isAdmin) {
      throw httpError(404, "Listing not found.");
    }

    let result = listing;
    if (listing.status === "approved" && !listing.sold && !isOwner) {
      result = (await Listing.incrementViews(String(listing._id))) || listing;
    }

    const sellerRating = await Review.getSellerRating(String(result.sellerId));
    res.status(200).json({
      success: true,
      // Anonymous visitors get the full public listing + rating, but
      // no seller account id (and never seller email/phone/address —
      // those fields are not part of the listing document returned here).
      data: {
        ...Listing.serializeListing(result, { includeSellerId: Boolean(req.user) }),
        sellerRating,
      },
    });
  } catch (error) {
    next(error);
  }
});

// PATCH|PUT /api/listings/:id — owner only
async function updateListing(req, res, next) {
  try {
    const listing = await loadListingOr404(req.params.id);
    assertOwner(listing, req.user);
    if (req.user.sellerSuspended) {
      throw httpError(403, "Suspended sellers cannot edit listings.");
    }

    const data = parseListingBody(req.body ?? {}, { partial: true });
    if (Object.keys(data).length === 0) {
      throw httpError(
        400,
        "Provide at least one field to update: title, description, price, categoryId, condition, location, images."
      );
    }
    if (data.categoryId) await assertCategoryExists(data.categoryId);

    const updated = await Listing.updateById(String(listing._id), data);
    res.status(200).json({ success: true, data: Listing.serializeListing(updated) });
  } catch (error) {
    next(error);
  }
}
router.patch("/listings/:id", verifyAuth, updateListing);
router.put("/listings/:id", verifyAuth, updateListing);

// DELETE /api/listings/:id — owner only
router.delete("/listings/:id", verifyAuth, async (req, res, next) => {
  try {
    const listing = await loadListingOr404(req.params.id);
    assertOwner(listing, req.user);
    await Listing.deleteById(String(listing._id));
    res.status(200).json({
      success: true,
      message: "Listing deleted.",
      data: { id: String(listing._id) },
    });
  } catch (error) {
    next(error);
  }
});

// --- Admin actions -------------------------------------------------------

async function loadAdminListing(req) {
  const listing = await loadListingOr404(req.params.id);
  return listing;
}

/** Notify the seller about an approve/reject listing decision. */
async function notifySellerOfListingDecision(listing, status) {
  try {
    await createNotification({
      userId: listing.sellerId,
      type: status === "approved" ? "listing_approved" : "listing_rejected",
      title:
        status === "approved" ? "Listing approved" : "Listing rejected",
      message:
        status === "approved"
          ? `Your listing "${listing.title}" was approved and is now live.`
          : `Your listing "${listing.title}" was rejected by an admin.`,
      listingId: listing._id,
    });
  } catch (error) {
    console.error("Could not create listing decision notification:", error.message);
  }
}

router.patch(
  "/listings/:id/approve",
  verifyAuth,
  requireRole("admin"),
  async (req, res, next) => {
    try {
      const listing = await loadAdminListing(req);
      if (listing.status === "sold") {
        throw httpError(409, "Sold listings cannot be approved or rejected.");
      }
      const updated = await Listing.updateStatus(String(listing._id), "approved");
      await notifySellerOfListingDecision(listing, "approved");
      res.status(200).json({ success: true, data: Listing.serializeListing(updated) });
    } catch (error) {
      next(error);
    }
  }
);

router.patch(
  "/listings/:id/reject",
  verifyAuth,
  requireRole("admin"),
  async (req, res, next) => {
    try {
      const listing = await loadAdminListing(req);
      if (listing.status === "sold") {
        throw httpError(409, "Sold listings cannot be approved or rejected.");
      }
      const updated = await Listing.updateStatus(String(listing._id), "rejected");
      await notifySellerOfListingDecision(listing, "rejected");
      res.status(200).json({ success: true, data: Listing.serializeListing(updated) });
    } catch (error) {
      next(error);
    }
  }
);

async function setFeaturedHandler(req, res, next) {
  try {
    const listing = await loadAdminListing(req);

    let featured = true;
    if (hasOwn(req.body ?? {}, "featured")) {
      const value = req.body.featured;
      if (value === true || value === "true") featured = true;
      else if (value === false || value === "false") featured = false;
      else throw httpError(400, "featured must be a boolean.");
    }

    if (featured && listing.status !== "approved") {
      throw httpError(409, "Only approved listings can be featured.");
    }

    const updated = await Listing.setFeatured(String(listing._id), featured);
    res.status(200).json({ success: true, data: Listing.serializeListing(updated) });
  } catch (error) {
    next(error);
  }
}
router.patch("/listings/:id/feature", verifyAuth, requireRole("admin"), setFeaturedHandler);
router.patch("/listings/:id/unfeature", verifyAuth, requireRole("admin"), async (req, res, next) => {
  try {
    const listing = await loadAdminListing(req);
    const updated = await Listing.setFeatured(String(listing._id), false);
    res.status(200).json({ success: true, data: Listing.serializeListing(updated) });
  } catch (error) {
    next(error);
  }
});

// DELETE /api/listings/:id/remove — admin removal of any listing
router.delete(
  "/listings/:id/remove",
  verifyAuth,
  requireRole("admin"),
  async (req, res, next) => {
    try {
      const listing = await loadAdminListing(req);
      await Listing.deleteById(String(listing._id));
      res.status(200).json({
        success: true,
        message: "Listing removed by admin.",
        data: { id: String(listing._id) },
      });
    } catch (error) {
      next(error);
    }
  }
);

module.exports = router;
