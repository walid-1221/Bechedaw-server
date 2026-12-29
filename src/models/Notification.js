const { ObjectId } = require("mongodb");
const { getDb } = require("../config/db");
const { httpError } = require("../utils/httpError");
const { isObjectIdString } = require("../utils/validate");

function collection() {
  const db = getDb();
  if (!db) throw httpError(503, "Database is not connected.");
  return db.collection("notifications");
}

function toObjectIdOrString(id) {
  if (id === null || id === undefined) return null;
  return isObjectIdString(String(id)) ? new ObjectId(String(id)) : id;
}

function serializeNotification(doc) {
  if (!doc) return null;
  return {
    id: String(doc._id),
    userId: doc.userId ? String(doc.userId) : null,
    type: doc.type,
    title: doc.title,
    message: doc.message,
    applicationId: doc.applicationId ? String(doc.applicationId) : null,
    listingId: doc.listingId ? String(doc.listingId) : null,
    orderId: doc.orderId ? String(doc.orderId) : null,
    isRead: Boolean(doc.isRead),
    readAt: doc.readAt ?? null,
    createdAt: doc.createdAt ?? null,
    updatedAt: doc.updatedAt ?? null,
  };
}

async function createNotification({ userId, type, title, message, applicationId = null, listingId = null, orderId = null }) {
  const now = new Date();
  const result = await collection().insertOne({
    userId: toObjectIdOrString(userId),
    type,
    title,
    message,
    applicationId: toObjectIdOrString(applicationId),
    listingId: toObjectIdOrString(listingId),
    orderId: toObjectIdOrString(orderId),
    isRead: false,
    readAt: null,
    createdAt: now,
    updatedAt: now,
  });
  return collection().findOne({ _id: result.insertedId });
}

async function listForUser(userId, { skip, limit }) {
  const filter = { userId: toObjectIdOrString(userId) };
  const total = await collection().countDocuments(filter);
  const unread = await collection().countDocuments({ ...filter, isRead: false });
  const docs = await collection()
    .find(filter)
    .sort({ createdAt: -1 })
    .skip(skip)
    .limit(limit)
    .toArray();
  return { docs, total, unread };
}

/** Mark one of the user's own notifications read. Returns the doc or null. */
async function markRead(id, userId) {
  if (!isObjectIdString(id)) return null;
  const filter = { _id: new ObjectId(id), userId: toObjectIdOrString(userId) };
  const existing = await collection().findOne(filter);
  if (!existing) return null;
  if (!existing.isRead) {
    const now = new Date();
    await collection().updateOne(filter, {
      $set: { isRead: true, readAt: now, updatedAt: now },
    });
  }
  return collection().findOne({ _id: new ObjectId(id) });
}

module.exports = {
  createNotification,
  listForUser,
  markRead,
  serializeNotification,
};
