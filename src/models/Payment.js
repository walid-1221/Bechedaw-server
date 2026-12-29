const { ObjectId } = require("mongodb");
const { getDb } = require("../config/db");
const { httpError } = require("../utils/httpError");
const { isObjectIdString } = require("../utils/validate");

const PAYMENT_STATUSES = ["pending", "paid", "failed", "cancelled", "refunded"];

function collection() {
  const db = getDb();
  if (!db) throw httpError(503, "Database is not connected.");
  return db.collection("payments");
}

function toObjectIdOrString(id) {
  if (id === null || id === undefined) return null;
  return isObjectIdString(String(id)) ? new ObjectId(String(id)) : id;
}

function serializePayment(doc) {
  if (!doc) return null;
  return {
    id: String(doc._id),
    orderId: doc.orderId ? String(doc.orderId) : null,
    buyerId: doc.buyerId ? String(doc.buyerId) : null,
    sellerId: doc.sellerId ? String(doc.sellerId) : null,
    listingId: doc.listingId ? String(doc.listingId) : null,
    listingTitle: doc.listingTitle || null,
    amount: doc.amount,
    currency: doc.currency || "bdt",
    status: doc.status,
    transactionId: doc.transactionId,
    stripeSessionId: doc.stripeSessionId || null,
    stripePaymentIntentId: doc.stripePaymentIntentId || null,
    refundId: doc.refundId || null,
    paidAt: doc.paidAt ?? null,
    refundedAt: doc.refundedAt ?? null,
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

async function findByStripeSessionId(sessionId) {
  if (!sessionId) return null;
  return collection().findOne({ stripeSessionId: sessionId });
}

async function findByTransactionId(transactionId) {
  if (!transactionId) return null;
  return collection().findOne({ transactionId });
}

async function create(doc) {
  const now = new Date();
  const result = await collection().insertOne({
    ...doc,
    status: "pending",
    paidAt: null,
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

async function listPayments(filter, { skip, limit }) {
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
  PAYMENT_STATUSES,
  create,
  collection,
  findById,
  findByOrderId,
  findByStripeSessionId,
  findByTransactionId,
  listPayments,
  serializePayment,
  toObjectIdOrString,
  updateById,
};
