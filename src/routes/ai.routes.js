const express = require("express");
const { ObjectId } = require("mongodb");
const { verifyAuth } = require("../middleware/auth");
const { httpError } = require("../utils/httpError");
const {
  escapeRegExp,
  hasOwn,
  parseRequiredString,
} = require("../utils/validate");
const Listing = require("../models/Listing");
const geminiService = require("../services/geminiService");

const router = express.Router();

const RATE_LIMIT = 10;
const RATE_WINDOW_MS = 60 * 1000;
const hitsByUser = new Map();

function checkRateLimit(userId) {
  const now = Date.now();
  const hits = (hitsByUser.get(userId) || []).filter((t) => now - t < RATE_WINDOW_MS);
  if (hits.length >= RATE_LIMIT) {
    hitsByUser.set(userId, hits);
    throw httpError(429, "You're sending messages too quickly. Please wait a minute and try again.");
  }
  hits.push(now);
  hitsByUser.set(userId, hits);
}

function parseHistory(body) {
  if (!hasOwn(body, "history") || body.history === undefined) return [];
  if (!Array.isArray(body.history) || body.history.length > 10) {
    throw httpError(400, "history must be an array of at most 10 messages.");
  }
  return body.history.map((item, index) => {
    if (!item || typeof item !== "object") {
      throw httpError(400, `history[${index}] must be an object with role and content.`);
    }
    const role = item.role === "model" ? "assistant" : item.role;
    if (role !== "user" && role !== "assistant") {
      throw httpError(400, `history[${index}].role must be "user" or "assistant".`);
    }
    if (typeof item.content !== "string" || item.content.trim() === "") {
      throw httpError(400, `history[${index}].content must be a non-empty string.`);
    }
    if (item.content.length > 1000) {
      throw httpError(400, `history[${index}].content must be at most 1000 characters.`);
    }
    return { role, content: item.content.trim() };
  });
}

const STOPWORDS = new Set([
  "the", "and", "for", "with", "want", "wants", "need", "needs", "looking", "look",
  "find", "show", "get", "buy", "please", "this", "that", "have", "has", "are",
  "can", "you", "me", "my", "any", "some", "under", "below", "over", "above",
  "less", "than", "more", "budget", "price", "cost", "taka", "bdt", "tk",
  "new", "used", "refurbished", "like", "condition", "good", "best", "cheap",
]);

function tokenize(message) {
  return [...new Set((message.toLowerCase().match(/[a-z0-9]+/g) || []))]
    .filter((word) => word.length >= 3 && !/^\d+$/.test(word) && !STOPWORDS.has(word));
}

function parsePriceIntent(message) {
  const lower = message.toLowerCase();
  const amount = (text) => {
    const match = text.match(/(\d{1,9}(?:\.\d+)?)/);
    return match ? Number(match[1]) : null;
  };

  let min = null;
  let max = null;
  const under = lower.match(/\b(?:under|below|less than|max(?:imum)?|budget)\b[^0-9]{0,12}(\d{1,9}(?:\.\d+)?)/);
  if (under) max = Number(under[1]);
  const over = lower.match(/\b(?:over|above|at least|min(?:imum)?)\b[^0-9]{0,12}(\d{1,9}(?:\.\d+)?)/);
  if (over) min = Number(over[1]);
  if (max === null && min === null) {
    const bare = lower.match(/(\d{1,9}(?:\.\d+)?)\s*(?:tk|bdt|taka)\b/);
    if (bare) max = Number(bare[1]);
  }
  return { min, max };
}

async function findCategoryIntent(message) {
  const categories = await Listing.collection().db.collection("categories")
    .find({ isActive: { $ne: false } })
    .sort({ name: 1 })
    .toArray();

  const lower = message.toLowerCase();
  const sorted = [...categories].sort(
    (a, b) => String(b.name).length - String(a.name).length
  );
  for (const category of sorted) {
    const name = String(category.name || "").toLowerCase();
    const slugWords = String(category.slug || "").replace(/-/g, " ");
    if (name && lower.includes(name)) return category;
    if (slugWords && slugWords !== name && lower.includes(slugWords)) return category;
  }
  return null;
}

async function findLocationIntent(message, baseMatch) {
  const locations = await Listing.collection()
    .aggregate([
      { $match: baseMatch },
      { $group: { _id: "$location" } },
      { $limit: 50 },
    ])
    .toArray();

  const lower = message.toLowerCase();
  const sorted = locations
    .map((row) => row._id)
    .filter(Boolean)
    .sort((a, b) => String(b).length - String(a).length);
  for (const location of sorted) {
    if (lower.includes(String(location).toLowerCase())) return String(location);
  }
  return null;
}

function parseConditionIntent(message) {
  const lower = message.toLowerCase();
  if (/like[- ]new/.test(lower)) return "like-new";
  if (/\brefurbished\b/.test(lower)) return "refurbished";
  if (/\bused\b/.test(lower)) return "used";
  if (/\bnew\b/.test(lower)) return "new";
  return null;
}

/**
 * Search approved, unsold listings in MongoDB from the user's message.
 * Returns safe listing fields only (no seller/contact data).
 */
async function searchListingsForMessage(message) {
  const baseMatch = { status: "approved", sold: { $ne: true } };
  const match = { ...baseMatch };

  const { min, max } = parsePriceIntent(message);
  const priceFilter = {};
  if (min !== null) priceFilter.$gte = min;
  if (max !== null) priceFilter.$lte = max;
  if (Object.keys(priceFilter).length) match.price = priceFilter;

  const condition = parseConditionIntent(message);
  if (condition) match.condition = condition;

  const category = await findCategoryIntent(message);
  if (category) match.categoryId = category._id;

  const location = await findLocationIntent(message, baseMatch);
  if (location) match.location = new RegExp(escapeRegExp(location), "i");

  const tokens = tokenize(message).filter((word) => {
    const categoryName = category ? String(category.name).toLowerCase() : "";
    return !categoryName.split(/\s+/).includes(word);
  });

  const pipeline = [{ $match: match }];
  if (tokens.length) {
    const regex = tokens.map(escapeRegExp).join("|");
    pipeline.push({
      $addFields: {
        _score: {
          $add: [
            {
              $cond: [
                { $regexMatch: { input: "$title", regex, options: "i" } },
                2,
                0,
              ],
            },
            {
              $cond: [
                { $regexMatch: { input: "$description", regex, options: "i" } },
                1,
                0,
              ],
            },
          ],
        },
      },
    });
    pipeline.push({ $sort: { _score: -1, isFeatured: -1, views: -1, createdAt: -1 } });
  } else {
    pipeline.push({ $sort: { isFeatured: -1, views: -1, createdAt: -1 } });
  }
  pipeline.push(
    { $limit: 5 },
    {
      $project: {
        _id: 1,
        title: 1,
        description: 1,
        price: 1,
        condition: 1,
        location: 1,
        categoryId: 1,
        images: { $slice: ["$images", 1] },
        views: 1,
        isFeatured: 1,
        createdAt: 1,
      },
    }
  );

  return Listing.collection().aggregate(pipeline).toArray();
}

function toModelListing(doc) {
  return {
    id: String(doc._id),
    title: doc.title,
    description: String(doc.description || "").slice(0, 300),
    price: doc.price,
    currency: "BDT",
    condition: doc.condition,
    location: doc.location || null,
    url: `/browse/${doc._id}`,
  };
}

function toClientListing(doc) {
  return {
    id: String(doc._id),
    title: doc.title,
    price: doc.price,
    condition: doc.condition,
    location: doc.location || null,
    categoryId: doc.categoryId ? String(doc.categoryId) : null,
    images: Array.isArray(doc.images) ? doc.images : [],
    isFeatured: Boolean(doc.isFeatured),
    views: doc.views || 0,
    createdAt: doc.createdAt ?? null,
  };
}

// POST /api/ai/chat — Bechedaw Assistant (login required, rate limited)
router.post("/ai/chat", verifyAuth, async (req, res, next) => {
  try {
    const body = req.body ?? {};
    const message = parseRequiredString(body, "message", { min: 1, max: 1000 });
    const history = parseHistory(body);

    checkRateLimit(req.user.id);
    geminiService.assertGeminiConfigured();

    const docs = await searchListingsForMessage(message);
    const modelListings = docs.map(toModelListing);

    const reply = await geminiService.generateAssistantReply({
      message,
      history,
      listings: modelListings,
    });

    res.status(200).json({
      success: true,
      data: {
        reply,
        recommendedListings: docs.map(toClientListing),
      },
    });
  } catch (error) {
    next(error);
  }
});

module.exports = router;
