const { MongoClient } = require("mongodb");
const config = require("./env");

// Official MongoDB Node.js driver (no Mongoose).
let cachedClient = null;
let cachedDb = null;
let connectionPromise = null;
let dbStatus = "disconnected";

function getDbStatus() {
  return dbStatus;
}

function getDb() {
  return cachedDb;
}

/**
 * Connect to MongoDB once and reuse the client/Db.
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

  if (cachedDb) {
    return true;
  }

  if (!connectionPromise) {
    dbStatus = "connecting";
    const client = new MongoClient(config.mongoUri, {
      serverSelectionTimeoutMS: 5000,
    });

    connectionPromise = client
      .connect()
      .then(() => {
        cachedClient = client;
        cachedDb = client.db();
        dbStatus = "connected";
        console.log("MongoDB connected");
        return true;
      })
      .catch(async (error) => {
        console.error("MongoDB connection failed:", error.message);
        dbStatus = "disconnected";
        connectionPromise = null;
        await client.close().catch(() => {});
        return false;
      });
  }

  return connectionPromise;
}

async function closeDB() {
  connectionPromise = null;
  if (cachedClient) {
    await cachedClient.close().catch(() => {});
  }
  cachedClient = null;
  cachedDb = null;
  dbStatus = "disconnected";
}

module.exports = { connectDB, closeDB, getDb, getDbStatus };
