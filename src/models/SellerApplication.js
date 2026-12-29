const { ObjectId } = require("mongodb");
const { getDb } = require("../config/db");
const { httpError } = require("../utils/httpError");
const { isObjectIdString } = require("../utils/validate");

const APPLICATION_STATUSES = ["pending", "approved", "rejected"];

function collection() {
  const db = getDb();
  if (!db) throw httpError(503, "Database is not connected.");
  return db.collection("sellerApplications");
}

function toObjectIdOrString(id) {
  return isObjectIdString(String(id)) ? new ObjectId(String(id)) : id;
}

function serializeApplication(doc) {
  if (!doc) return null;
  return {
    id: String(doc._id),
    userId: doc.userId ? String(doc.userId) : null,
    businessName: doc.businessName,
    businessDescription: doc.businessDescription,
    // Canonical stored field; nidImage is kept as a readable alias.
    documentImage: doc.documentImage || doc.nidImage || null,
    nidImage: doc.documentImage || doc.nidImage || null,
    status: doc.status,
    reviewedBy: doc.reviewedBy ? String(doc.reviewedBy) : null,
    reviewedAt: doc.reviewedAt ?? null,
    rejectionReason: doc.rejectionReason || null,
    createdAt: doc.createdAt ?? null,
    updatedAt: doc.updatedAt ?? null,
  };
}

async function findById(id) {
  if (!isObjectIdString(id)) return null;
  return collection().findOne({ _id: new ObjectId(id) });
}

async function findPendingByUserId(userId) {
  return collection().findOne(
    { userId: toObjectIdOrString(userId), status: "pending" },
    { sort: { createdAt: -1 } }
  );
}

async function listOwn(userId) {
  return collection()
    .find({ userId: toObjectIdOrString(userId) })
    .sort({ createdAt: -1 })
    .toArray();
}

async function listAll(filter, { skip, limit }) {
  const total = await collection().countDocuments(filter);
  const docs = await collection()
    .find(filter)
    .sort({ createdAt: -1 })
    .skip(skip)
    .limit(limit)
    .toArray();
  return { docs, total };
}

async function create(doc) {
  const now = new Date();
  const result = await collection().insertOne({
    ...doc,
    status: "pending",
    reviewedBy: null,
    reviewedAt: null,
    rejectionReason: null,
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

/**
 * Resolve the user's pending application (if any) as part of an admin
 * seller decision made through another path (approve/reject a pending
 * registered seller, or promote a user). Returns the updated
 * application or null when there is no pending application.
 */
async function resolvePendingForUser(userId, status, reviewedById, { rejectionReason = null } = {}) {
  const pending = await findPendingByUserId(userId);
  if (!pending) return null;
  return updateById(String(pending._id), {
    status,
    reviewedBy: toObjectIdOrString(reviewedById),
    reviewedAt: new Date(),
    rejectionReason: status === "rejected" ? rejectionReason : null,
  });
}

module.exports = {
  APPLICATION_STATUSES,
  create,
  collection,
  findById,
  findPendingByUserId,
  listAll,
  listOwn,
  resolvePendingForUser,
  serializeApplication,
  toObjectIdOrString,
  updateById,
};
