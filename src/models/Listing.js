const { ObjectId } = require("mongodb");
const { getDb } = require("../config/db");
const { httpError } = require("../utils/httpError");
const { isObjectIdString } = require("../utils/validate");

const LISTING_STATUSES = ["pending", "approved", "rejected", "sold"];
const LISTING_CONDITIONS = ["new", "like-new", "used", "refurbished"];

function collection() {
  const db = getDb();
  if (!db) throw httpError(503, "Database is not connected.");
  return db.collection("listings");
}

function serializeListing(doc, options = {}) {
  if (!doc) return null;
  return {
    id: String(doc._id),
    title: doc.title,
    description: doc.description,
    price: doc.price,
    categoryId: doc.categoryId ? String(doc.categoryId) : null,
    condition: doc.condition,
    location: doc.location,
    images: Array.isArray(doc.images) ? doc.images : [],
    // Seller identity is private-ish account data: anonymous/public
    // responses pass includeSellerId:false and get null here. Signed-in
    // owner/admin flows keep the id they need for ownership checks.
    sellerId:
      options.includeSellerId === false
        ? null
        : doc.sellerId
          ? String(doc.sellerId)
          : null,
    status: doc.status,
    isFeatured: Boolean(doc.isFeatured),
    sold: Boolean(doc.sold),
    soldAt: doc.soldAt ?? null,
    soldOrderId: doc.soldOrderId ? String(doc.soldOrderId) : null,
    views: typeof doc.views === "number" ? doc.views : 0,
    createdAt: doc.createdAt ?? null,
    updatedAt: doc.updatedAt ?? null,
  };
}

async function findById(id) {
  if (!isObjectIdString(id)) return null;
  return collection().findOne({ _id: new ObjectId(id) });
}

async function create(doc) {
  const now = new Date();
  const result = await collection().insertOne({
    ...doc,
    createdAt: now,
    updatedAt: now,
  });
  return findById(String(result.insertedId));
}

async function updateById(id, fields) {
  await collection().updateOne(
    { _id: new ObjectId(id) },
    { $set: { ...fields, updatedAt: new Date() } }
  );
  return findById(id);
}

async function updateStatus(id, status) {
  return updateById(id, { status });
}

async function setFeatured(id, featured) {
return updateById(id, { isFeatured: featured });
}

/**
 * Atomically claim a listing as sold for one order.
 * Returns true only for the caller that wins the claim; documents
 * created before `sold` existed (undefined) count as unsold.
 */
async function claimAsSold(id, orderId) {
  const result = await collection().updateOne(
    { _id: new ObjectId(id), status: "approved", sold: { $ne: true } },
    {
      $set: {
        status: "sold",
        sold: true,
        soldAt: new Date(),
        soldOrderId: new ObjectId(orderId),
        updatedAt: new Date(),
      },
    }
  );
  return result.modifiedCount === 1;
}

/** Clear the sold claim and restore `approved` (e.g. after an admin refund). */
async function clearSold(id, orderId) {
  await collection().updateOne(
    { _id: new ObjectId(id), soldOrderId: new ObjectId(orderId) },
    {
      $set: {
        status: "approved",
        sold: false,
        soldAt: null,
        soldOrderId: null,
        updatedAt: new Date(),
      },
    }
  );
}

/** Atomically increment the view counter and return the fresh document. */
async function incrementViews(id) {
  await collection().updateOne({ _id: new ObjectId(id) }, { $inc: { views: 1 } });
  return findById(id);
}

async function deleteById(id) {
  const result = await collection().deleteOne({ _id: new ObjectId(id) });
  return result.deletedCount === 1;
}

async function countByCategory(categoryId) {
  return collection().countDocuments({ categoryId: new ObjectId(categoryId) });
}

/** Generic paged query used by public, owner, and admin lists. */
async function listListings(filter, sort, { skip, limit }) {
  const total = await collection().countDocuments(filter);
  const docs = await collection()
    .find(filter)
    .sort(sort)
    .skip(skip)
    .limit(limit)
    .toArray();
  return { docs, total };
}

module.exports = {
  LISTING_CONDITIONS,
  LISTING_STATUSES,
  claimAsSold,
  clearSold,
  collection,
  countByCategory,
  create,
  deleteById,
  findById,
  incrementViews,
  listListings,
  serializeListing,
  setFeatured,
  updateById,
  updateStatus,
};
