const mongoose = require("mongoose");
const config = require("./env");

let connectionPromise = null;

const stateNames = ["disconnected", "connected", "connecting", "disconnecting"];

function getDbStatus() {
  return stateNames[mongoose.connection.readyState] || "unknown";
}

/**
 * Connect to MongoDB once and reuse the connection.
 * Safe to call on every request: on Vercel (serverless) the cached
 * promise/connection is reused across warm invocations, and a failed
 * attempt is cleared so the next request retries instead of staying broken.
 * Returns true if connected, false otherwise (never throws), so that
 * GET /health can still respond and report the database status.
 */
async function connectDB() {
  if (!config.mongoUri) {
    console.warn(
      "MONGODB_URI is not set. Server will run without a database connection."
    );
    return false;
  }

  if (mongoose.connection.readyState === 1) {
    return true;
  }

  if (!connectionPromise) {
    connectionPromise = mongoose
      .connect(config.mongoUri, { serverSelectionTimeoutMS: 5000 })
      .then(() => {
        console.log(`MongoDB connected: ${mongoose.connection.host}`);
        return true;
      })
      .catch((error) => {
        console.error("MongoDB connection failed:", error.message);
        connectionPromise = null;
        return false;
      });
  }

  return connectionPromise;
}

module.exports = { connectDB, getDbStatus };
