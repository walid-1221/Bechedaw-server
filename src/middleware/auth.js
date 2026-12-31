// jose is pinned to v5, which ships a CommonJS build — require()
// works on every supported Node runtime (incl. Vercel). (jose v6 is
// ESM-only and crashed require()-based startup with ERR_REQUIRE_ESM.)
const { createRemoteJWKSet, jwtVerify } = require("jose");
const config = require("../config/env");
const { getDb } = require("../config/db");
const { User, isBannedUser, toPublicUser } = require("../models/User");

// Remote JWKS for the Better Auth JWT plugin (created once; jose caches
// the fetched keys and refetches when it sees an unknown kid).
const remoteJwks = config.jwksUrl ? createRemoteJWKSet(new URL(config.jwksUrl)) : null;

function httpError(statusCode, message) {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
}

function getBearerToken(req) {
  const header = req.get("authorization") || "";
  const [scheme, token] = header.split(" ");
  if (scheme !== "Bearer" || !token) return null;
  return token;
}

/**
 * Verify the Better Auth JWT (signature via JWKS, plus iss/aud/exp),
 * then load the user fresh from MongoDB.
 * Returns the public (serialized) user. Throws errors with statusCode:
 * 401 missing/invalid token or unknown user, 403 banned, 503 if the
 * auth server or database is not configured/reachable.
 */
async function authenticate(req) {
  const token = getBearerToken(req);
  if (!token) {
    throw httpError(401, "Missing Authorization: Bearer <token> header.");
  }
  if (!remoteJwks) {
    throw httpError(
      503,
      "Auth is not configured on the server (set BETTER_AUTH_URL or AUTH_JWKS_URL)."
    );
  }

  let payload;
  try {
    const verified = await jwtVerify(token, remoteJwks, {
      ...(config.authBaseUrl
        ? { issuer: config.authBaseUrl, audience: config.authBaseUrl }
        : {}),
    });
    payload = verified.payload;
  } catch {
    throw httpError(401, "Invalid or expired token.");
  }

  const userId = payload.sub || payload.id;
  if (!userId) {
    throw httpError(401, "Token does not identify a user.");
  }

  if (!getDb()) {
    throw httpError(503, "Database is not connected.");
  }

  const user = await User.findByAuthId(String(userId));
  if (!user) {
    throw httpError(401, "User not found.");
  }
  if (isBannedUser(user)) {
    throw httpError(403, "This account has been banned.");
  }

  return toPublicUser(user);
}

/** Route guard: a valid JWT for an existing, non-banned user is required. */
async function verifyAuth(req, res, next) {
  try {
    req.user = await authenticate(req);
    next();
  } catch (error) {
    next(error);
  }
}

/** Like verifyAuth, but anonymous requests continue without a user. */
async function optionalAuth(req, res, next) {
  if (!getBearerToken(req)) {
    return next();
  }
  try {
    req.user = await authenticate(req);
  } catch {
    // Invalid/expired token on an optional route: stay anonymous.
    req.user = null;
  }
  return next();
}

/**
 * Role guard. Use AFTER verifyAuth, e.g. requireRole("admin").
 * Checks the role loaded from MongoDB (req.user), never the token.
 */
function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.user) {
      return next(httpError(401, "Authentication required."));
    }
    if (!roles.includes(req.user.role)) {
      return next(
        httpError(403, `Forbidden: this action requires role ${roles.join(" or ")}.`)
      );
    }
    return next();
  };
}

/**
 * Approved-seller guard for seller-only actions.
 * role "seller" alone is not enough: sellerStatus must be "approved"
 * (sellers start as "pending" at registration).
 */
function requireApprovedSeller(req, res, next) {
  if (!req.user) {
    return next(httpError(401, "Authentication required."));
  }
  if (req.user.role !== "seller") {
    return next(httpError(403, "Forbidden: seller role required."));
  }
  if (req.user.sellerSuspended) {
    return next(httpError(403, "Forbidden: seller account is suspended."));
  }
  if (req.user.sellerStatus !== "approved") {
    return next(
      httpError(
        403,
        req.user.sellerStatus === "pending"
          ? "Forbidden: seller account is pending approval."
          : "Forbidden: seller account is not approved."
      )
    );
  }
  return next();
}

module.exports = {
  verifyAuth,
  optionalAuth,
  requireRole,
  requireApprovedSeller,
  // Exported for reuse/tests:
  authenticate,
  isBannedUser,
};
