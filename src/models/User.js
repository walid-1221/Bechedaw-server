const mongoose = require("mongoose");

// Better Auth owns the "user" collection in the same MongoDB database
// (via its MongoDB adapter in client/src/lib/auth.js). This read model
// mirrors its fields so the Express API can load the current user and
// enforce role / sellerStatus / banned from the database — the source
// of truth — instead of trusting claims inside the JWT.
//
// Better Auth's Mongo adapter stores `id` as `_id`:
// a generated ObjectId (its default ID generator), which the JWT `sub`
// claim carries as a 24-hex string. Lookups therefore try ObjectId
// first and fall back to the raw string.
const userSchema = new mongoose.Schema(
  {
    _id: { type: mongoose.Schema.Types.Mixed },
    name: String,
    email: String,
    emailVerified: Boolean,
    image: String,
    role: String,
    sellerStatus: String,
    banned: Boolean,
    banReason: String,
    banExpires: Date,
    createdAt: Date,
    updatedAt: Date,
  },
  {
    collection: "user",
    strict: false,
    // Never let Mongoose cast a query _id into an ObjectId by itself:
    // _id is Mixed above, so values pass through unchanged.
  }
);

userSchema.statics.findByAuthId = function findByAuthId(authId) {
  const candidates = [];
  if (/^[a-fA-F0-9]{24}$/.test(authId)) {
    candidates.push(new mongoose.Types.ObjectId(authId));
  }
  candidates.push(authId);

  return this.findOne({ _id: { $in: candidates } }).lean();
};

// A ban is active while banned=true and (no expiry or expiry in the future).
function isBannedUser(user, now = new Date()) {
  if (!user || user.banned !== true) return false;
  if (!user.banExpires) return true;
  return new Date(user.banExpires).getTime() > now.getTime();
}

// Explicit allow-list serializer for API responses (e.g. GET /api/me).
// Anything not listed here (internal/plugin fields) never leaves the server.
function toPublicUser(user) {
  if (!user) return null;
  const banned = isBannedUser(user);

  return {
    id: String(user._id ?? user.id),
    name: user.name ?? null,
    email: user.email ?? null,
    emailVerified: Boolean(user.emailVerified),
    image: user.image || null,
    role: user.role || "user",
    // Buyers have no sellerStatus (null); sellers are pending/approved/rejected.
    sellerStatus: user.sellerStatus || null,
    banned,
    banReason: banned ? user.banReason || null : null,
    banExpires: banned && user.banExpires ? user.banExpires : null,
    createdAt: user.createdAt ?? null,
    updatedAt: user.updatedAt ?? null,
  };
}

const User = mongoose.models.User || mongoose.model("User", userSchema);

module.exports = { User, isBannedUser, toPublicUser };
