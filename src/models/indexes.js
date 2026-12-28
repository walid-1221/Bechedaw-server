const { getDb } = require("../config/db");

// Created once per process (indexes persist in MongoDB afterwards).
// Failures (e.g. pre-existing duplicate slugs) are logged, not fatal:
// uniqueness is also checked in application code.
let indexesPromise = null;

async function ensureIndexes() {
  const db = getDb();
  if (!db) return false;

  if (!indexesPromise) {
    indexesPromise = (async () => {
      const specs = [
        ["categories", { slug: 1 }, { unique: true }],
        ["categories", { name: 1 }, {}],
        ["listings", { status: 1, createdAt: -1 }, {}],
        ["listings", { sellerId: 1, createdAt: -1 }, {}],
        ["listings", { categoryId: 1, status: 1 }, {}],
        ["listings", { status: 1, price: 1 }, {}],
      ];
      for (const [name, keys, options] of specs) {
        try {
          await db.collection(name).createIndex(keys, options);
        } catch (error) {
          console.warn(`Could not create index ${name} ${JSON.stringify(keys)}:`, error.message);
        }
      }
      return true;
    })();
  }

  return indexesPromise;
}

// A duplicate-key error from MongoDB (unique slug index) -> HTTP 409.
function isDuplicateKeyError(error) {
  return error && error.code === 11000;
}

module.exports = { ensureIndexes, isDuplicateKeyError };
