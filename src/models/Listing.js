const { ObjectId } = require("mongodb");
const { getDb } = require("../config/db");
const { httpError } = require("../utils/httpError");
const { isObjectIdString } = require("../utils/validate");

const LISTING_STATUSES = ["pending", "approved", "rejected"];
const LISTING_CONDITIONS = ["new", "used", "refurbished"];

function collection() {
  const db = getDb();
  if (!db) throw httpError(503, "Database is not connected.");
  return db.collection("listings");
}

function serializeListing(doc) {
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
    sellerId: doc.sellerId ? String(doc.sellerId) : null,
    status: doc.status,
    featured: Boolean(doc.featured),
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
  return updateById(id, { featured });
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
