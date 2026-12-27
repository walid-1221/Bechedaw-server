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
};

module.exports = config;
