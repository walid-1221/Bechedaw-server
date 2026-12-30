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
        ["users", { role: 1, sellerStatus: 1 }, {}],
        ["sellerApplications", { userId: 1, status: 1 }, {}],
        // One pending application per user, enforced by MongoDB too
        // (application code checks first and returns 409).
        [
          "sellerApplications",
          { userId: 1 },
          { unique: true, partialFilterExpression: { status: "pending" } },
        ],
        ["notifications", { userId: 1, createdAt: -1 }, {}],
        ["notifications", { userId: 1, isRead: 1 }, {}],
        ["orders", { buyerId: 1, createdAt: -1 }, {}],
        ["orders", { sellerId: 1, createdAt: -1 }, {}],
        ["orders", { listingId: 1, status: 1 }, {}],
        ["orders", { status: 1, createdAt: -1 }, {}],
        ["payments", { transactionId: 1 }, { unique: true }],
        ["payments", { orderId: 1 }, { unique: true }],
        // Partial (string-only), NOT sparse: sparse still indexes explicit
        // nulls, so a failed checkout's payment (stripeSessionId: null)
        // would block every later payment insert with a duplicate key.
        [
          "payments",
          { stripeSessionId: 1 },
          { unique: true, partialFilterExpression: { stripeSessionId: { $type: "string" } } },
        ],
        ["payments", { status: 1, createdAt: -1 }, {}],
        // One review per order, enforced by MongoDB too.
        ["reviews", { orderId: 1 }, { unique: true }],
        ["reviews", { sellerId: 1, createdAt: -1 }, {}],
        ["reviews", { listingId: 1, createdAt: -1 }, {}],
        ["reviews", { buyerId: 1, createdAt: -1 }, {}],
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
