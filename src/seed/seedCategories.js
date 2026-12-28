// Seed script: inserts/updates the 6 starter categories by slug.
// Idempotent — running it again updates the same documents.
// Run from the server/ directory:  npm run seed:categories
// (loads ../.env relative to server/, falling back to ./server/.env
//  resolution below so it also works when invoked from the repo root
//  as: node server/src/seed/seedCategories.js)
const path = require("node:path");

require("dotenv").config({
  path: path.join(__dirname, "../../.env"),
  quiet: true,
});

const { connectDB, closeDB, getDb } = require("../config/db");
const Category = require("../models/Category");
const { ensureIndexes } = require("../models/indexes");

const CATEGORIES = [
  {
    name: "Electronics",
    slug: "electronics",
    description: "Phones, laptops, cameras, audio and other gadgets.",
    image: null,
  },
  {
    name: "Fashion",
    slug: "fashion",
    description: "Clothing, shoes, watches and accessories.",
    image: null,
  },
  {
    name: "Home & Living",
    slug: "home-living",
    description: "Furniture, decor, kitchen and household items.",
    image: null,
  },
  {
    name: "Vehicles",
    slug: "vehicles",
    description: "Cars, motorcycles, bicycles and vehicle parts.",
    image: null,
  },
  {
    name: "Books & Media",
    slug: "books-media",
    description: "Books, movies, music and games.",
    image: null,
  },
  {
    name: "Sports & Outdoors",
    slug: "sports-outdoors",
    description: "Fitness equipment, outdoor gear and sporting goods.",
    image: null,
  },
];

async function seedCategories(db) {
  const categories = db.collection("categories");
  await ensureIndexes();

  let inserted = 0;
  let updated = 0;

  for (const category of CATEGORIES) {
    const now = new Date();
    const result = await categories.updateOne(
      { slug: category.slug },
      {
        $set: {
          name: category.name,
          slug: category.slug,
          description: category.description,
          image: category.image,
          updatedAt: now,
        },
        $setOnInsert: { createdAt: now },
      },
      { upsert: true }
    );
    if (result.upsertedCount === 1) inserted += 1;
    else updated += 1;
  }

  return { inserted, updated, total: CATEGORIES.length };
}

async function main() {
  const connected = await connectDB();
  if (!connected) {
    throw new Error(
      "Could not connect to MongoDB. Check MONGODB_URI in server/.env (see .env.example)."
    );
  }

  const db = getDb();
  const result = await seedCategories(db);
  const categories = await Category.listWithCounts();

  console.log(
    `Seed complete: ${result.inserted} inserted, ${result.updated} updated, ${result.total} categories total.`
  );
  for (const category of categories) {
    console.log(
      `- ${category.name} (${category.slug}) — ${category.listingCount} approved listing(s)`
    );
  }
}

if (require.main === module) {
  main()
    .catch((error) => {
      console.error("Seed failed:", error.message);
      process.exitCode = 1;
    })
    .finally(async () => {
      await closeDB();
    });
}

module.exports = { CATEGORIES, seedCategories };
