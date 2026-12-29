const express = require("express");
const { verifyAuth } = require("../middleware/auth");
const { httpError } = require("../utils/httpError");
const { isObjectIdString, parseRequiredString } = require("../utils/validate");
const Listing = require("../models/Listing");
const Wishlist = require("../models/Wishlist");

const router = express.Router();

async function wishlistPayload(userId) {
  const result = await Wishlist.getWishlistListings(userId);
  if (!result) throw httpError(404, "User not found.");
  return {
    count: result.count,
    listingIds: result.listingIds,
    listings: result.listings,
  };
}

function parseListingId(value) {
  const listingId = parseRequiredString({ listingId: value }, "listingId", { min: 1, max: 24 });
  if (!isObjectIdString(listingId)) {
    throw httpError(400, "listingId must be a valid MongoDB ObjectId.");
  }
  return listingId;
}

async function assertSavableListing(listingId) {
  const listing = await Listing.findById(listingId);
  if (!listing) throw httpError(404, "Listing not found.");
  if (listing.status !== "approved" || listing.sold) {
    throw httpError(403, "Only approved, available listings can be saved to the wishlist.");
  }
  return listing;
}

// GET /api/wishlist/me — my saved listings (with count)
router.get("/wishlist/me", verifyAuth, async (req, res, next) => {
  try {
    res.status(200).json({ success: true, data: await wishlistPayload(req.user.id) });
  } catch (error) {
    next(error);
  }
});

// POST /api/wishlist — save a listing (idempotent)
router.post("/wishlist", verifyAuth, async (req, res, next) => {
  try {
    const listingId = parseListingId(req.body?.listingId);
    await assertSavableListing(listingId);

    const ids = await Wishlist.getWishlistIds(req.user.id);
    if (ids === null) throw httpError(404, "User not found.");
    if (!ids.includes(listingId)) {
      await Wishlist.setWishlistIds(req.user.id, [...ids, listingId]);
    }

    res.status(200).json({ success: true, data: await wishlistPayload(req.user.id) });
  } catch (error) {
    next(error);
  }
});

// POST /api/wishlist/toggle — save if absent, remove if present
router.post("/wishlist/toggle", verifyAuth, async (req, res, next) => {
  try {
    const listingId = parseListingId(req.body?.listingId);
    const ids = await Wishlist.getWishlistIds(req.user.id);
    if (ids === null) throw httpError(404, "User not found.");

    let saved;
    if (ids.includes(listingId)) {
      await Wishlist.setWishlistIds(req.user.id, ids.filter((id) => id !== listingId));
      saved = false;
    } else {
      await assertSavableListing(listingId);
      await Wishlist.setWishlistIds(req.user.id, [...ids, listingId]);
      saved = true;
    }

    const payload = await wishlistPayload(req.user.id);
    res.status(200).json({ success: true, data: { ...payload, saved } });
  } catch (error) {
    next(error);
  }
});

// DELETE /api/wishlist/:listingId — remove a saved listing (idempotent)
router.delete("/wishlist/:listingId", verifyAuth, async (req, res, next) => {
  try {
    const listingId = parseListingId(req.params.listingId);
    const ids = await Wishlist.getWishlistIds(req.user.id);
    if (ids === null) throw httpError(404, "User not found.");
    if (ids.includes(listingId)) {
      await Wishlist.setWishlistIds(req.user.id, ids.filter((id) => id !== listingId));
    }
    res.status(200).json({ success: true, data: await wishlistPayload(req.user.id) });
  } catch (error) {
    next(error);
  }
});

module.exports = router;
