const config = require("../config/env");
const { httpError } = require("../utils/httpError");

// Bechedaw Assistant replies via Google Gemini. The route passes only
// safe listing fields (id/title/description/price/condition/location/url)
// plus platform FAQ facts — never seller emails, ids beyond the public
// listing id, or any credentials.

function isMockEnabled() {
  return config.geminiMock;
}

function assertGeminiConfigured() {
  if (!isMockEnabled() && !config.geminiApiKey) {
    throw httpError(
      503,
      "AI assistant is not configured on the server (set GEMINI_API_KEY in server/.env)."
    );
  }
}

const PLATFORM_FACTS = `
Platform facts you may use:
- Buying: browse approved listings, open a listing, use Buy Now, enter a shipping address, and pay securely with Stripe (currency BDT, test mode in development). The order is confirmed once payment is verified, the seller marks it shipped, and the buyer marks it delivered.
- Selling: apply on the Become a Seller page with business details and an ID document. An admin approves sellers. Approved sellers create listings, which start as pending and go live after admin approval. Admins can feature listings.
- Payments & refunds: payments are processed by Stripe in BDT. Admins can refund paid orders from the admin orders page; refunding makes the listing available again.
- Reviews: only the buyer of a delivered order can review that order, once per order, with a 1-5 star rating and a comment. Sellers display their average rating on listing pages.
- Wishlist: signed-in users can save listings with the heart button and find them under My Wishlist.
`;

function buildPrompt({ message, history, listings }) {
  const conversation = (history || [])
    .map((item) => `${item.role === "assistant" ? "Assistant" : "User"}: ${item.content}`)
    .join("\n");

  return [
    "You are Bechedaw Assistant, the help assistant for the Bechedaw.com marketplace.",
    "Rules:",
    "- Use ONLY the listings JSON below for any listing, price, condition or location you mention. Never invent listings, prices, sellers or discounts.",
    "- Each listing has matchNote/matchLabel. 'exact_match' items satisfy the requested item, location and budget — recommend them normally.",
    "- If NO listing has matchNote 'exact_match' (or the JSON list is empty), FIRST clearly say that no listing matches the requested item, location and budget right now. Never recommend unrelated products.",
    "- Listings with any other matchNote are close alternatives of the same type only: present them ONLY after that clear no-exact-match statement, explicitly labelled with their matchLabel (e.g. 'Above your budget' or 'Different location'), never as exact matches.",
    "- If the JSON list is empty, say clearly that nothing matches and suggest trying different keywords, a wider budget, or browsing categories — recommend nothing else.",
    "- Prices are in BDT. Refer to listings by their title and price from the JSON; the app shows clickable cards for them, so you do not need URLs.",
    "- Keep answers short, friendly and practical. For general questions (buying, selling, payments, refunds, reviews, wishlist), answer from the platform facts.",
    PLATFORM_FACTS,
    `Listings that match the user's message (JSON):\n${JSON.stringify(listings)}`,
    conversation ? `Conversation so far:\n${conversation}` : "",
    `User message: ${message}`,
  ]
    .filter(Boolean)
    .join("\n\n");
}

function mockReply({ message, listings }) {
  const text = message.toLowerCase();

  let faq = null;
  if (/refund|payment|pay|stripe|charge/.test(text)) {
    faq =
      "Payments are processed securely with Stripe in BDT. Your order is confirmed once payment is verified, then the seller ships it and you mark it delivered. Paid orders can be refunded by an admin from the orders page.";
  } else if (/review|rating|star/.test(text)) {
    faq =
      "You can review an item after your order is delivered — once per order, with a 1-5 star rating and a comment. Sellers show their average rating on listing pages.";
  } else if (/sell|seller|listing|post an item|add.*item/.test(text)) {
    faq =
      "To sell on Bechedaw.com: apply on the Become a Seller page with your business details and an ID document. Once an admin approves you, create listings from your seller dashboard — each listing is reviewed by an admin before it goes public.";
  } else if (/buy|order|checkout|deliver|ship/.test(text)) {
    faq =
      "To buy: open a listing, tap Buy Now, enter your shipping address, and pay securely with Stripe (BDT). The seller then marks the order shipped and you mark it delivered when it arrives.";
  } else if (/wishlist|save/.test(text)) {
    faq =
      "Tap the heart on any listing to save it to your wishlist, then find everything under My Wishlist in your dashboard.";
  }

  const top = listings?.[0];
  const hasExact = listings?.some((l) => !l.matchNote || l.matchNote === "exact_match");
  const listingLine = !top
    ? "No listings match that item, location and budget right now — try different keywords, a wider budget, or browse the categories. I don't have any close alternatives to suggest either."
    : hasExact
      ? `I found ${listings.length} matching listing${listings.length === 1 ? "" : "s"}. Top match: "${top.title}" for BDT ${top.price} (${top.condition}, ${top.location}). Tap its card below to view it.`
      : `No listing exactly matches that item, location and budget right now. Closest alternative${listings.length === 1 ? "" : "s"} (${top.matchLabel || "close match"}): ${listings.map((l) => `"${l.title}" for BDT ${l.price} (${l.condition}, ${l.location})`).join("; ")}. Tap a card below to view it.`;

  return faq ? `${faq}\n\n${listingLine}` : listingLine;
}

async function generateAssistantReply({ message, history = [], listings = [] }) {
  assertGeminiConfigured();

  if (isMockEnabled()) {
    return mockReply({ message, listings });
  }

  const prompt = buildPrompt({ message, history, listings });

  let response;
  try {
    response = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(config.geminiModel)}:generateContent`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": config.geminiApiKey,
        },
        body: JSON.stringify({
          contents: [{ role: "user", parts: [{ text: prompt }] }],
          generationConfig: { temperature: 0.2, maxOutputTokens: 512 },
        }),
        signal: AbortSignal.timeout(20000),
      }
    );
  } catch (error) {
    console.error("Gemini request failed:", error.message);
    throw httpError(502, "AI assistant is temporarily unavailable. Please try again.");
  }

  const data = await response.json().catch(() => null);
  if (!response.ok) {
    console.error(
      `Gemini request failed with status ${response.status}: ${data?.error?.message || "unknown error"}`
    );
    throw httpError(502, "AI assistant is temporarily unavailable. Please try again.");
  }

  const parts = data?.candidates?.[0]?.content?.parts || [];
  const reply = parts
    .map((part) => (typeof part?.text === "string" ? part.text : ""))
    .join("")
    .trim();
  if (!reply) {
    throw httpError(502, "AI assistant returned an empty reply. Please try again.");
  }
  return reply;
}

module.exports = {
  assertGeminiConfigured,
  generateAssistantReply,
  isMockEnabled,
};
