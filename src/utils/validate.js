const { httpError } = require("./httpError");

const OBJECT_ID_RE = /^[a-fA-F0-9]{24}$/;

function isObjectIdString(value) {
  return typeof value === "string" && OBJECT_ID_RE.test(value);
}

function hasOwn(obj, key) {
  return obj != null && Object.prototype.hasOwnProperty.call(obj, key);
}

function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Required trimmed string field from a request body. */
function parseRequiredString(body, field, { min = 1, max = 1000 } = {}) {
  const value = body?.[field];
  if (typeof value !== "string") {
    throw httpError(400, `${field} is required and must be a string.`);
  }
  const trimmed = value.trim();
  if (trimmed.length < min) {
    throw httpError(400, `${field} must be at least ${min} character(s) long.`);
  }
  if (trimmed.length > max) {
    throw httpError(400, `${field} must be at most ${max} characters long.`);
  }
  return trimmed;
}

/**
 * Optional trimmed string field. Returns undefined when the field is
 * absent; null/empty string clears it to "" when clearValue is given
 * by the caller via the returned value. Empty string -> "" if
 * allowEmpty, otherwise a validation error when present-but-empty is
 * not meaningful. For create flows callers map "" -> null.
 */
function parseOptionalString(body, field, { min = 0, max = 1000, allowEmpty = true } = {}) {
  if (!hasOwn(body, field) || body[field] === undefined) return undefined;
  const value = body[field];
  if (value === null) return allowEmpty ? "" : null;
  if (typeof value !== "string") {
    throw httpError(400, `${field} must be a string.`);
  }
  const trimmed = value.trim();
  if (!allowEmpty && trimmed.length === 0) {
    throw httpError(400, `${field} must not be empty.`);
  }
  if (trimmed.length < min) {
    throw httpError(400, `${field} must be at least ${min} character(s) long.`);
  }
  if (trimmed.length > max) {
    throw httpError(400, `${field} must be at most ${max} characters long.`);
  }
  return trimmed;
}

function parsePrice(value, field = "price") {
  let num;
  if (typeof value === "number") {
    num = value;
  } else if (typeof value === "string" && /^\d+(\.\d+)?$/.test(value.trim())) {
    num = Number(value.trim());
  } else {
    throw httpError(400, `${field} must be a number greater than 0.`);
  }
  if (!Number.isFinite(num) || num <= 0 || num > 1_000_000_000) {
    throw httpError(400, `${field} must be a number greater than 0.`);
  }
  return Math.round(num * 100) / 100;
}

/** Price bounds from query strings (min may be 0). */
function parsePriceBound(value, field) {
  if (typeof value !== "string" || !/^\d+(\.\d+)?$/.test(value.trim())) {
    throw httpError(400, `${field} must be a non-negative number.`);
  }
  const num = Number(value.trim());
  if (!Number.isFinite(num) || num < 0 || num > 1_000_000_000) {
    throw httpError(400, `${field} must be a non-negative number.`);
  }
  return num;
}

function parseEnum(value, field, allowed) {
  if (typeof value !== "string" || !allowed.includes(value)) {
    throw httpError(400, `${field} must be one of: ${allowed.join(", ")}.`);
  }
  return value;
}

function parseOptionalUrl(value, field) {
  if (typeof value !== "string" || value.trim().length === 0 || value.trim().length > 1000) {
    throw httpError(400, `${field} must be a valid http(s) URL.`);
  }
  let url;
  try {
    url = new URL(value.trim());
  } catch {
    throw httpError(400, `${field} must be a valid http(s) URL.`);
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw httpError(400, `${field} must be a valid http(s) URL.`);
  }
  return value.trim();
}

/** images: array of up to 10 http(s) URLs. */
function parseImages(value) {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.length > 10) {
    throw httpError(400, "images must be an array of at most 10 URL strings.");
  }
  return value.map((item, index) => parseOptionalUrl(item, `images[${index}]`));
}

function parsePositiveIntParam(value, field, { min, max, fallback }) {
  if (value === undefined) return fallback;
  if (typeof value !== "string" || !/^\d+$/.test(value.trim())) {
    throw httpError(400, `${field} must be an integer between ${min} and ${max}.`);
  }
  const num = Number(value.trim());
  if (num < min || num > max) {
    throw httpError(400, `${field} must be an integer between ${min} and ${max}.`);
  }
  return num;
}

function parsePagination(query) {
  const page = parsePositiveIntParam(query.page, "page", { min: 1, max: 100000, fallback: 1 });
  const limit = parsePositiveIntParam(query.limit, "limit", { min: 1, max: 100, fallback: 20 });
  return { page, limit, skip: (page - 1) * limit };
}

function paginationMeta(total, { page, limit }) {
  return {
    page,
    limit,
    total,
    totalPages: Math.max(1, Math.ceil(total / limit)),
  };
}

/** Single string query value (repeated params arrive as an array). */
function singleQueryString(query, field, { max = 500 } = {}) {
  const value = query?.[field];
  if (value === undefined) return undefined;
  if (typeof value !== "string") {
    throw httpError(400, `${field} must be a single string value.`);
  }
  const trimmed = value.trim();
  if (trimmed.length > max) {
    throw httpError(400, `${field} must be at most ${max} characters long.`);
  }
  return trimmed === "" ? undefined : trimmed;
}

module.exports = {
  escapeRegExp,
  hasOwn,
  isObjectIdString,
  parseEnum,
  parseImages,
  parseOptionalString,
  parseOptionalUrl,
  parsePagination,
  parsePrice,
  parsePriceBound,
  parseRequiredString,
  paginationMeta,
  singleQueryString,
};
