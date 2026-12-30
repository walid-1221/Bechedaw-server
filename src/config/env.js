const dotenv = require("dotenv");

dotenv.config({ quiet: true });

const clientOrigins = (process.env.CLIENT_URL || "http://localhost:3000")
  .split(",")
  .map((origin) => origin.trim().replace(/\/$/, ""))
  .filter(Boolean);

// Better Auth runs in the client (Next.js) app. Its JWT plugin issues
// tokens with iss = aud = BETTER_AUTH_URL and publishes public keys at
// {BETTER_AUTH_URL}/api/auth/jwks. AUTH_JWKS_URL can override the JWKS
// location directly; BETTER_AUTH_URL must match the auth server exactly.
const authBaseUrl = (process.env.BETTER_AUTH_URL || "").replace(/\/$/, "");

const config = {
  port: Number(process.env.PORT) || 5000,
  nodeEnv: process.env.NODE_ENV || "development",
  mongoUri: process.env.MONGODB_URI || "",
  clientOrigins,
  authBaseUrl,
  jwksUrl: process.env.AUTH_JWKS_URL || (authBaseUrl ? `${authBaseUrl}/api/auth/jwks` : ""),
  // Stripe Checkout (test mode keys look like sk_test_...).
  stripeSecretKey: process.env.STRIPE_SECRET_KEY || "",
  // Public base URL of this API, used to build Stripe success/cancel
  // callback URLs. Defaults to the local dev server.
  serverUrl: (process.env.SERVER_URL || `http://localhost:${Number(process.env.PORT) || 5000}`).replace(
    /\/$/,
    ""
  ),
  // Test-only fake Stripe sessions (never in production).
  stripeMock:
    process.env.STRIPE_MOCK === "true" && process.env.NODE_ENV !== "production",
  // Bechedaw Assistant (Google Gemini).
  geminiApiKey: process.env.GEMINI_API_KEY || "",
  // Default model per official docs (ai.google.dev/gemini-api/docs/models):
  // gemini-2.5-flash is deprecated; its replacement is gemini-3.5-flash-lite.
  geminiModel: process.env.GEMINI_MODEL || "gemini-3.5-flash-lite",
  // Mock replies may run ONLY when explicitly in development/test —
  // never in production (or when NODE_ENV is unset/other).
  geminiMock:
    process.env.GEMINI_MOCK === "true" &&
    (process.env.NODE_ENV === "development" || process.env.NODE_ENV === "test"),
};

module.exports = config;
