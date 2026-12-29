const { ObjectId } = require("mongodb");
const { getDb } = require("../config/db");
const { httpError } = require("../utils/httpError");
const { isObjectIdString } = require("../utils/validate");

const ORDER_STATUSES = ["pending", "confirmed", "shipped", "delivered", "cancelled", "refunded"];

function collection() {
  const db = getDb();
  if (!db) throw httpError(503, "Database is not connected.");
  return db.collection("orders");
}

function toObjectIdOrString(id) {
  if (id === null || id === undefined) return null;
  return isObjectIdString(String(id)) ? new ObjectId(String(id)) : id;
}

function serializeOrder(doc) {
  if (!doc) return null;
  return {
    id: String(doc._id),
    buyerId: doc.buyerId ? String(doc.buyerId) : null,
    sellerId: doc.sellerId ? String(doc.sellerId) : null,
    listingId: doc.listingId ? String(doc.listingId) : null,
    categoryId: doc.categoryId ? String(doc.categoryId) : null,
    listingTitle: doc.listingTitle || null,
    listingImage: doc.listingImage || null,
    buyerName: doc.buyerName || null,
    sellerName: doc.sellerName || null,
    amount: doc.amount,
    currency: doc.currency || "bdt",
    transactionId: doc.transactionId || null,
    paymentId: doc.paymentId ? String(doc.paymentId) : null,
    shippingAddress: doc.shippingAddress || null,
    status: doc.status,
    paidAt: doc.paidAt ?? null,
    shippedAt: doc.shippedAt ?? null,
    deliveredAt: doc.deliveredAt ?? null,
    cancelledAt: doc.cancelledAt ?? null,
    refundedAt: doc.refundedAt ?? null,
    createdAt: doc.createdAt ?? null,
    updatedAt: doc.updatedAt ?? null,
  };
}

async function findById(id) {
  if (!isObjectIdString(id)) return null;
  return collection().findOne({ _id: new ObjectId(id) });
}

async function findPendingByListing(listingId) {
  return collection().findOne(
    { listingId: toObjectIdOrString(listingId), status: "pending" },
    { sort: { createdAt: -1 } }
  );
}

async function create(doc) {
  const now = new Date();
  const result = await collection().insertOne({
    ...doc,
    status: "pending",
    paidAt: null,
    shippedAt: null,
    deliveredAt: null,
    cancelledAt: null,
    refundedAt: null,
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

async function listOrders(filter, { skip, limit }) {
  const total = await collection().countDocuments(filter);
  const docs = await collection()
    .find(filter)
    .sort({ createdAt: -1 })
    .skip(skip)
    .limit(limit)
    .toArray();
  return { docs, total };
}

module.exports = {
  ORDER_STATUSES,
  create,
  collection,
  findById,
  findPendingByListing,
  listOrders,
  serializeOrder,
  toObjectIdOrString,
  updateById,
};
