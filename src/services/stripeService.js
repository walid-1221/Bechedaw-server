const crypto = require("node:crypto");
const config = require("../config/env");
const { httpError } = require("../utils/httpError");

// Thin wrapper around Stripe Checkout so routes never touch the SDK
// directly (and tests can run against a deterministic mock).
//
// Real mode: needs STRIPE_SECRET_KEY (sk_test_... for test mode).
// Mock mode (STRIPE_MOCK=true, non-production only): fake checkout
// sessions kept in memory — used by the integration tests so no real
// Stripe account/network is involved. Mock sessions start unpaid;
// tests flip them with __setMockSessionPaid.

let stripeClient = null;

function isMockEnabled() {
  return config.stripeMock;
}

function assertStripeConfigured() {
  if (!isMockEnabled() && !config.stripeSecretKey) {
    throw httpError(
      503,
      "Stripe is not configured on the server (set STRIPE_SECRET_KEY in server/.env)."
    );
  }
}

function getStripe() {
  assertStripeConfigured();
  if (!stripeClient) {
    // Lazy require: the SDK is only constructed when actually needed.
    const Stripe = require("stripe");
    stripeClient = new Stripe(config.stripeSecretKey);
  }
  return stripeClient;
}

const mockSessions = new Map();

function mockSessionView(session) {
  return {
    id: session.id,
    url: session.url,
    status: session.status,
    payment_status: session.payment_status,
    amount_total: session.amount_total,
    currency: session.currency,
    metadata: session.metadata,
    payment_intent: session.payment_intent,
  };
}

async function createCheckoutSession({ order, payment, listing, successUrl, cancelUrl }) {
  assertStripeConfigured();

  const amountTotal = Math.round(order.amount * 100);
  const metadata = {
    orderId: String(order._id),
    paymentId: String(payment._id),
    transactionId: payment.transactionId,
    listingId: String(listing._id),
    buyerId: String(order.buyerId),
    sellerId: String(order.sellerId),
  };

  if (isMockEnabled()) {
    const id = `cs_test_${crypto.randomBytes(12).toString("hex")}`;
    const session = {
      id,
      url: `https://checkout.stripe.test/pay/${id}`,
      status: "open",
      payment_status: "unpaid",
      amount_total: amountTotal,
      currency: "bdt",
      metadata,
      payment_intent: `pi_test_${crypto.randomBytes(8).toString("hex")}`,
      successUrl,
      cancelUrl,
    };
    mockSessions.set(id, session);
    return mockSessionView(session);
  }

  const session = await getStripe().checkout.sessions.create({
    mode: "payment",
    // Explicit card type: accounts with automatic payment methods can
    // otherwise fail with "No valid payment method types" for BDT.
    // (Stripe removed `payment_method_types` in favour of
    // `allowed_payment_method_types` — see the 2026-09-30 changelog.)
    allowed_payment_method_types: ["card"],
    success_url: successUrl,
    cancel_url: cancelUrl,
    line_items: [
      {
        quantity: 1,
        price_data: {
          currency: "bdt",
          unit_amount: amountTotal,
          product_data: {
            name: listing.title,
            ...(listing.images?.[0] ? { images: [listing.images[0]] } : {}),
          },
        },
      },
    ],
    metadata,
    payment_intent_data: { metadata },
  });
  return session;
}

async function retrieveCheckoutSession(sessionId) {
  assertStripeConfigured();

  if (isMockEnabled()) {
    const session = mockSessions.get(sessionId);
    if (!session) {
      const error = new Error(`No such checkout session: ${sessionId}`);
      error.code = "mock_session_not_found";
      throw error;
    }
    return mockSessionView(session);
  }

  return getStripe().checkout.sessions.retrieve(sessionId, { expand: ["payment_intent"] });
}

async function createRefund(paymentIntentId, metadata = {}) {
  assertStripeConfigured();

  if (isMockEnabled()) {
    return {
      id: `re_test_${crypto.randomBytes(8).toString("hex")}`,
      status: "succeeded",
      payment_intent: paymentIntentId || null,
    };
  }

  if (!paymentIntentId) {
    throw httpError(409, "This payment has no Stripe payment intent to refund.");
  }
  return getStripe().refunds.create({ payment_intent: paymentIntentId, metadata });
}

// --- Test-only helpers (mock mode) -------------------------------------

function __setMockSessionPaid(sessionId) {
  const session = mockSessions.get(sessionId);
  if (!session) throw new Error(`No such mock session: ${sessionId}`);
  session.payment_status = "paid";
  session.status = "complete";
  return mockSessionView(session);
}

function __setMockSessionExpired(sessionId) {
  const session = mockSessions.get(sessionId);
  if (!session) throw new Error(`No such mock session: ${sessionId}`);
  session.payment_status = "unpaid";
  session.status = "expired";
  return mockSessionView(session);
}

function __getMockSession(sessionId) {
  const session = mockSessions.get(sessionId);
  return session ? mockSessionView(session) : null;
}

module.exports = {
  assertStripeConfigured,
  createCheckoutSession,
  createRefund,
  getStripe,
  isMockEnabled,
  retrieveCheckoutSession,
  __getMockSession,
  __setMockSessionExpired,
  __setMockSessionPaid,
};
