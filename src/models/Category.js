const { ObjectId } = require("mongodb");
const { getDb } = require("../config/db");
const { httpError } = require("../utils/httpError");
const { escapeRegExp, isObjectIdString } = require("../utils/validate");

function collection() {
  const db = getDb();
  if (!db) throw httpError(503, "Database is not connected.");
  return db.collection("categories");
}

function serializeCategory(doc, listingCount) {
  if (!doc) return null;
  const serialized = {
    id: String(doc._id),
    name: doc.name,
    slug: doc.slug,
    description: doc.description || null,
    image: doc.image || null,
    isActive: doc.isActive !== false,
    createdAt: doc.createdAt ?? null,
    updatedAt: doc.updatedAt ?? null,
  };
  if (typeof listingCount === "number") serialized.listingCount = listingCount;
  else if (typeof doc.listingCount === "number") serialized.listingCount = doc.listingCount;
  return serialized;
}

function slugify(name) {
  const slug = String(name)
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80)
    .replace(/-+$/g, "");
  return slug || "category";
}

async function findById(id) {
  if (!isObjectIdString(id)) return null;
  return collection().findOne({ _id: new ObjectId(id) });
}

async function findBySlug(slug) {
  if (typeof slug !== "string" || slug.trim() === "") return null;
  return collection().findOne({ slug: slug.trim().toLowerCase() });
}

/** Resolve a route/query value that may be an ObjectId or a slug. */
async function findByIdOrSlug(value) {
  if (isObjectIdString(value)) return findById(value);
  return findBySlug(value);
}

async function nameExists(name, excludeId) {
  const filter = { name: new RegExp(`^${escapeRegExp(name)}$`, "i") };
  if (excludeId && isObjectIdString(excludeId)) {
    filter._id = { $ne: new ObjectId(excludeId) };
  }
  return Boolean(await collection().findOne(filter));
}

async function slugExists(slug, excludeId) {
  const filter = { slug };
  if (excludeId && isObjectIdString(excludeId)) {
    filter._id = { $ne: new ObjectId(excludeId) };
  }
  return Boolean(await collection().findOne(filter));
}

/** First free slug for a name: base, base-2, base-3, ... */
async function uniqueSlug(name, excludeId) {
  const base = slugify(name);
  let candidate = base;
  let suffix = 2;
  while (await slugExists(candidate, excludeId)) {
    candidate = `${base}-${suffix}`;
    suffix += 1;
  }
  return candidate;
}

async function listWithCounts({ activeOnly = false } = {}) {
  return collection()
    .aggregate([
      ...(activeOnly ? [{ $match: { isActive: { $ne: false } } }] : []),
      {
        $lookup: {
          from: "listings",
          let: { categoryId: "$_id" },
          pipeline: [
            {
              $match: {
                $expr: {
                  $and: [
                    { $eq: ["$categoryId", "$$categoryId"] },
                    { $eq: ["$status", "approved"] },
                    { $ne: ["$sold", true] },
                  ],
                },
              },
            },
          ],
          as: "_approvedListings",
        },
      },
      { $addFields: { listingCount: { $size: "$_approvedListings" } } },
      { $project: { _approvedListings: 0 } },
      { $sort: { name: 1 } },
    ])
    .toArray();
}

async function create(doc) {
  const now = new Date();
  const toInsert = { ...doc, createdAt: now, updatedAt: now };
  const result = await collection().insertOne(toInsert);
  return collection().findOne({ _id: result.insertedId });
}

async function updateById(id, fields) {
  await collection().updateOne(
    { _id: new ObjectId(id) },
    { $set: { ...fields, updatedAt: new Date() } }
  );
  return findById(id);
}

async function deleteById(id) {
  const result = await collection().deleteOne({ _id: new ObjectId(id) });
  return result.deletedCount === 1;
}

module.exports = {
  collection,
  create,
  deleteById,
  findById,
  findByIdOrSlug,
  findBySlug,
  listWithCounts,
  nameExists,
  serializeCategory,
  slugExists,
  slugify,
  uniqueSlug,
  updateById,
};
