const { MongoClient } = require("mongodb");
const config = require("./env");

// Official MongoDB Node.js driver (no Mongoose).
// Singleton client pattern: one MongoClient is created from
// MONGODB_URI (server/.env — never hardcode credentials in source)
// and reused across requests / warm serverless invocations.
let client = null;
let cachedDb = null;
let connectionPromise = null;
let dbStatus = "disconnected";

function getDbStatus() {
  return dbStatus;
}

function getDb() {
  return cachedDb;
}

function getClient() {
  if (!client) {
    client = new MongoClient(config.mongoUri, {
      serverSelectionTimeoutMS: 5000,
    });
  }
  return client;
}

/**
 * Connect to MongoDB once and reuse the client.
 * Safe to call on every request: subsequent calls return the same
 * client, and a failed attempt is cleared so the next call retries
 * instead of staying broken. Returns the MongoClient, or null when
 * MONGODB_URI is unset / the connection fails (never throws), so that
 * GET /health can still respond and report the database status.
 */
async function connectToMongoDB() {
  if (!config.mongoUri) {
    console.warn(
      "MONGODB_URI is not set. Server will run without a database connection."
    );
    return null;
  }

  if (cachedDb) {
    return client;
  }

  if (!connectionPromise) {
    dbStatus = "connecting";
    connectionPromise = getClient()
      .connect()
      .then(() => {
        cachedDb = getClient().db();
        dbStatus = "connected";
        console.log("You successfully connected to MongoDB!");
        return client;
      })
      .catch(async (error) => {
        console.error("MongoDB connection failed:", error.message);
        dbStatus = "disconnected";
        connectionPromise = null;
        await client.close().catch(() => {});
        client = null;
        cachedDb = null;
        return null;
      });
  }

  return connectionPromise;
}

/** Boolean wrapper kept for existing callers (app middleware, seed). */
async function connectDB() {
  return Boolean(await connectToMongoDB());
}

async function closeDB() {
  connectionPromise = null;
  if (client) {
    await client.close().catch(() => {});
  }
  client = null;
  cachedDb = null;
  dbStatus = "disconnected";
}

module.exports = { connectDB, connectToMongoDB, closeDB, getDb, getDbStatus };
