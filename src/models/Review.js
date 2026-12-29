const { ObjectId } = require("mongodb");
const { getDb } = require("../config/db");
const { httpError } = require("../utils/httpError");
const { isObjectIdString } = require("../utils/validate");

function collection() {
  const db = getDb();
  if (!db) throw httpError(503, "Database is not connected.");
  return db.collection("reviews");
}

function toObjectIdOrString(id) {
  if (id === null || id === undefined) return null;
  return isObjectIdString(String(id)) ? new ObjectId(String(id)) : id;
}

function serializeReview(doc) {
  if (!doc) return null;
  return {
    id: String(doc._id),
    listingId: doc.listingId ? String(doc.listingId) : null,
    orderId: doc.orderId ? String(doc.orderId) : null,
    buyerId: doc.buyerId ? String(doc.buyerId) : null,
    buyerName: doc.buyerName || null,
    sellerId: doc.sellerId ? String(doc.sellerId) : null,
    rating: doc.rating,
    comment: doc.comment,
    createdAt: doc.createdAt ?? null,
    updatedAt: doc.updatedAt ?? null,
  };
}

async function findById(id) {
  if (!isObjectIdString(id)) return null;
  return collection().findOne({ _id: new ObjectId(id) });
}

async function findByOrderId(orderId) {
  return collection().findOne({ orderId: toObjectIdOrString(orderId) });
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

async function deleteById(id) {
  const result = await collection().deleteOne({ _id: new ObjectId(id) });
  return result.deletedCount === 1;
}

async function listReviews(filter, { skip, limit }) {
  const total = await collection().countDocuments(filter);
  const docs = await collection()
    .find(filter)
    .sort({ createdAt: -1 })
    .skip(skip)
    .limit(limit)
    .toArray();
  return { docs, total };
}

/** Average rating + count for one seller (across all their listings). */
async function getSellerRating(sellerId) {
  const [stats] = await collection()
    .aggregate([
      { $match: { sellerId: toObjectIdOrString(sellerId) } },
      {
        $group: {
          _id: null,
          averageRating: { $avg: "$rating" },
          count: { $sum: 1 },
        },
      },
    ])
    .toArray();

  if (!stats) return { averageRating: null, count: 0 };
  return {
    averageRating: Math.round(stats.averageRating * 10) / 10,
    count: stats.count,
  };
}

module.exports = {
  create,
  collection,
  deleteById,
  findById,
  findByOrderId,
  getSellerRating,
  listReviews,
  serializeReview,
  toObjectIdOrString,
};
