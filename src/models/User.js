const { ObjectId } = require("mongodb");
const { getDb } = require("../config/db");
const { httpError } = require("../utils/httpError");

// Better Auth owns the "users" collection in the same MongoDB database
// (via its MongoDB adapter in client/src/lib/auth.js, with
// user.modelName = "users"). This module is a thin repository over that
// collection using the official MongoDB driver (no Mongoose), so the
// Express API can load the current user and enforce
// role / sellerStatus / isBanned from the database — the source of
// truth — instead of trusting claims inside the JWT.
//
// Stored assignment field names (see client/src/lib/auth.js):
//   profileImage (Better Auth's `image`, mapped via user.fields),
//   isBanned, phone, address, businessName, businessDescription,
//   wishlist (array of product ids), role, sellerStatus,
//   banReason, banExpires.
//
// Better Auth's Mongo adapter stores `id` as `_id`: a generated
// ObjectId, which the JWT `sub` claim carries as a 24-hex string.
// Lookups therefore try ObjectId first and fall back to the raw string.
async function findByAuthId(authId) {
  const db = getDb();
  if (!db) return null;

  const candidates = [];
  if (/^[a-fA-F0-9]{24}$/.test(authId)) {
    candidates.push(new ObjectId(authId));
  }
  candidates.push(authId);

  return db.collection("users").findOne({ _id: { $in: candidates } });
}

// A ban is active while isBanned=true and (no expiry or expiry in the future).
function isBannedUser(user, now = new Date()) {
  if (!user || user.isBanned !== true) return false;
  if (!user.banExpires) return true;
  return new Date(user.banExpires).getTime() > now.getTime();
}

// Explicit allow-list serializer for API responses (e.g. GET /api/me).
// Anything not listed here (internal/plugin fields) never leaves the server.
function toPublicUser(user) {
  if (!user) return null;
  const isBanned = isBannedUser(user);

  return {
    id: String(user._id ?? user.id),
    name: user.name ?? null,
    email: user.email ?? null,
    emailVerified: Boolean(user.emailVerified),
    // Stored as profileImage; fall back to legacy `image` just in case.
    profileImage: user.profileImage || user.image || null,
    phone: user.phone || null,
    address: user.address || null,
    businessName: user.businessName || null,
    businessDescription: user.businessDescription || null,
    wishlist: Array.isArray(user.wishlist) ? user.wishlist : [],
    role: user.role || "user",
    // Buyers have no sellerStatus (null); sellers are pending/approved/rejected.
    sellerStatus: user.sellerStatus || null,
    sellerSuspended: Boolean(user.sellerSuspended),
    sellerSuspendedReason: user.sellerSuspendedReason || null,
    sellerSuspendedAt: user.sellerSuspendedAt ?? null,
    isBanned,
    banReason: isBanned ? user.banReason || null : null,
    banExpires: isBanned && user.banExpires ? user.banExpires : null,
    createdAt: user.createdAt ?? null,
    updatedAt: user.updatedAt ?? null,
  };
}

function toObjectIdOrString(id) {
  return /^[a-fA-F0-9]{24}$/.test(String(id)) ? new ObjectId(String(id)) : id;
}

async function findById(id) {
  return findByAuthId(String(id));
}

async function updateById(id, fields) {
  const db = getDb();
  if (!db) return null;
  await db
    .collection("users")
    .updateOne({ _id: toObjectIdOrString(id) }, { $set: { ...fields, updatedAt: new Date() } });
  return findById(id);
}

async function listUsers(filter, { skip, limit }) {
  const db = getDb();
  if (!db) return { docs: [], total: 0 };
  const total = await db.collection("users").countDocuments(filter);
  const docs = await db
    .collection("users")
    .find(filter)
    .sort({ createdAt: -1 })
    .skip(skip)
    .limit(limit)
    .toArray();
  return { docs, total };
}

function collection() {
  const db = getDb();
  if (!db) throw httpError(503, "Database is not connected.");
  return db.collection("users");
}

// Kept as a `User` object with the same call shape the middleware used
// before the native-driver migration.
const User = { findByAuthId, findById, listUsers, updateById };

module.exports = { User, collection, findByAuthId, findById, isBannedUser, listUsers, toObjectIdOrString, toPublicUser, updateById };
