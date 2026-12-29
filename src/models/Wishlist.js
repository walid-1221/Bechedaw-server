const { ObjectId } = require("mongodb");
const { User } = require("./User");
const Listing = require("./Listing");
const { isObjectIdString } = require("../utils/validate");

// The wishlist lives on the Better Auth user document (`users.wishlist`,
// an array of listing id strings) — see client/src/lib/auth.js.

async function getWishlistIds(userId) {
  const user = await User.findById(userId);
  if (!user) return null;
  return Array.isArray(user.wishlist) ? user.wishlist.map(String) : [];
}

async function setWishlistIds(userId, ids) {
  await User.updateById(userId, { wishlist: ids });
  return ids;
}

async function getWishlistListings(userId) {
  const ids = await getWishlistIds(userId);
  if (!ids) return null;

  const objectIds = ids.filter(isObjectIdString).map((id) => new ObjectId(id));
  const docs = objectIds.length
    ? await Listing.collection().find({ _id: { $in: objectIds } }).toArray()
    : [];
  const byId = new Map(docs.map((doc) => [String(doc._id), doc]));

  // Keep wishlist order; listings that no longer exist are dropped
  // from the response (their ids stay stored until toggled off).
  const listings = ids
    .map((id) => byId.get(id))
    .filter(Boolean)
    .map(Listing.serializeListing);

  return { listingIds: ids, listings, count: listings.length };
}

module.exports = {
  getWishlistIds,
  getWishlistListings,
  setWishlistIds,
};
