// Demo seed: creates a realistic demo marketplace dataset.
//
// Run from server/:  npm run seed:demo
// Requires: MongoDB (MONGODB_URI in server/.env) and the client dev
// server running (Better Auth lives there), plus DEMO_PASSWORD in
// server/.env (never printed by this script).
//
// IDEMPOTENT + SAFE: this script never deletes or overwrites existing
// data. Existing demo users/categories/listings/orders/reviews are
// reused as-is; the only updates ever made are (a) approving the demo
// sellers it owns and (b) filling a missing category image / sold
// linkage on demo documents it created. Re-running changes nothing.
const path = require("node:path");

require("dotenv").config({
  path: path.join(__dirname, "../../.env"),
  quiet: true,
});

const { ObjectId } = require("mongodb");
const { connectDB, closeDB, getDb } = require("../config/db");
const config = require("../config/env");
const { ensureIndexes } = require("../models/indexes");

const img = (id) => `https://images.unsplash.com/${id}?auto=format&fit=crop&w=900&q=80`;
const IMG = {
  phoneSamsung: img("photo-1511707171634-5f897ff02aa9"),
  phoneIphone: img("photo-1510557880182-3d4d3cba35a5"),
  tabletIpad: img("photo-1544244015-0df4b3ffc6b0"),
  cameraCanon: img("photo-1516035069371-29a1b244cc32"),
  headphones: img("photo-1505740420928-5e560c06d30e"),
  laptopDesk: img("photo-1496181133206-80ce9b88a853"),
  earbuds: img("photo-1590658268037-6bf12165a8df"),
  smartwatch: img("photo-1579586337278-3befd40fd17a"),
  sofa: img("photo-1555041469-a586c61ea9bc"),
  dining: img("photo-1538688525198-9b88f6f53126"),
  chairWhite: img("photo-1503602642458-232111445657"),
  bed: img("photo-1505693416388-ac5ce068fe85"),
  bookshelf: img("photo-1594620302200-9a762244a156"),
  deskOffice: img("photo-1524758631624-e2822e304c36"),
  armchair: img("photo-1586023492125-27b2c045efd7"),
  bedroom: img("photo-1567016432779-094069958ea5"),
  carRed: img("photo-1552519507-da3b142c6e3d"),
  motorcycle: img("photo-1558981403-c5f9899a28bc"),
  bicycle: img("photo-1485965120184-e220f721d03e"),
  carDriveway: img("photo-1568605117036-5fe5e7bab0b7"),
  mustang: img("photo-1533473359331-0135ef1b58bf"),
  motorcycleRoad: img("photo-1449426468159-d96dbf08f19f"),
  bookSingle: img("photo-1544947950-fa07a98d237f"),
  booksStack: img("photo-1497633762265-9d179a990aa6"),
  bookOpen: img("photo-1543002588-bfa74002ed7e"),
  booksShelf: img("photo-1524578271613-d550eacf6090"),
  library: img("photo-1481627834876-b7833e8f5570"),
  bookLights: img("photo-1512820790803-83ca734da794"),
  sneakersRed: img("photo-1542291026-7eec264c27ff"),
  handbag: img("photo-1584917865442-de89df76afd3"),
  leatherJacket: img("photo-1551028719-00167b16eac5"),
  sunglasses: img("photo-1572635196237-14b3f281503f"),
  watchProduct: img("photo-1523275335684-37898b6baf30"),
  shirtMan: img("photo-1596755094514-f87e34085b2c"),
  jeans: img("photo-1542272604-787c3835535d"),
  fridge: img("photo-1571175443880-49e1d25b2bc5"),
  washingMachines: img("photo-1626806787461-102c1bfaaea1"),
  coffeeMachine: img("photo-1517668808822-9ebb02f2a0e6"),
  kitchenPot: img("photo-1585515320310-259814833e62"),
  microwave: img("photo-1574269909862-7e1d70bb8078"),
  tvLivingRoom: img("photo-1593359677879-a4bb92f829d1"),
  blender: img("photo-1570222094114-d054a817e56b"),
  ironing: img("photo-1558317374-067fb5f30001"),
};

const CATEGORY_DEFS = [
  { slug: "electronics", name: "Electronics", description: "Phones, laptops, cameras and gadgets.", image: IMG.phoneSamsung },
  { slug: "furniture", name: "Furniture", description: "Sofas, beds, tables and chairs for every room.", image: IMG.sofa },
  { slug: "vehicles", name: "Vehicles", description: "Cars, motorcycles, bicycles and more.", image: IMG.carDriveway },
  { slug: "books", name: "Books", description: "Textbooks, novels and study guides.", image: IMG.booksStack },
  { slug: "fashion", name: "Fashion", description: "Clothing, shoes, bags and accessories.", image: IMG.sneakersRed },
  { slug: "home-appliances", name: "Home Appliances", description: "Fridges, washers, kitchen appliances and more.", image: IMG.fridge },
];

const DEMO_USERS = [
  { email: "demo.seller1@example.com", name: "Rahim Uddin", accountType: "sell", businessName: "Rahim Electronics & Gadgets", businessDescription: "Trusted seller of quality used phones, laptops and home appliances in Dhaka.", phone: "+8801712345678", address: "Mirpur 10, Dhaka" },
  { email: "demo.seller2@example.com", name: "Sharmin Akter", accountType: "sell", businessName: "Sharmin Fashion & Home", businessDescription: "Furniture, fashion and books sourced with care in Chattogram.", phone: "+8801812345678", address: "Agrabad, Chattogram" },
  { email: "demo.seller3@example.com", name: "Tanvir Hasan", accountType: "sell", businessName: "Tanvir Motors", businessDescription: "Inspected cars and motorcycles with honest condition reports.", phone: "+8801912345678", address: "Zindabazar, Sylhet" },
  { email: "demo.buyer1@example.com", name: "Nusrat Jahan", accountType: "buy", phone: "+8801612345678", address: "Uttara, Dhaka" },
  { email: "demo.buyer2@example.com", name: "Arif Chowdhury", accountType: "buy", phone: "+8801512345678", address: "Halishahar, Chattogram" },
];

// 36 available approved listings (6 per category). `featured` marks 8.
const AVAILABLE_LISTINGS = [
  { category: "electronics", seller: 0, title: "Samsung Galaxy A52s 5G — used phone", description: "Used Samsung Galaxy A52s in excellent working condition. 8GB RAM, 256GB storage, new battery fitted. With box and charger. Factory reset done.", price: 28500, condition: "used", location: "Dhaka", image: IMG.phoneSamsung, featured: true },
  { category: "electronics", seller: 0, title: "Apple iPhone 12 (128GB) — used", description: "iPhone 12 in very good condition, battery health 89%. No scratches on screen, always used with cover and tempered glass. Face ID and True Tone working.", price: 42000, condition: "used", location: "Dhaka", image: IMG.phoneIphone, featured: true },
  { category: "electronics", seller: 0, title: "Sony WH-1000XM4 noise-cancelling headphones", description: "Premium Sony headphones bought from abroad, barely used. Industry-leading noise cancellation, 30-hour battery. Comes with hard case and cable.", price: 18500, condition: "like-new", location: "Dhaka", image: IMG.headphones, featured: true },
  { category: "electronics", seller: 0, title: "Canon EOS 2000D DSLR camera with 18-55mm lens", description: "Canon DSLR perfect for beginners. Shutter count under 8k, sensor clean. Includes kit lens, battery, charger and camera bag.", price: 38000, condition: "used", location: "Chattogram", image: IMG.cameraCanon },
  { category: "electronics", seller: 0, title: "HP Pavilion 15 laptop (Ryzen 5, 16GB RAM)", description: "Fast laptop for office work and study. Ryzen 5 processor, 16GB RAM, 512GB SSD. Fresh Windows install, battery lasts 4+ hours. Charger included.", price: 46000, condition: "used", location: "Gazipur", image: IMG.laptopDesk },
  { category: "electronics", seller: 0, title: "Samsung Galaxy Tab A8 tablet", description: "10.5-inch tablet in like-new condition with cover and screen protector from day one. Great for classes, reading and kids' learning apps.", price: 24000, condition: "like-new", location: "Chattogram", image: IMG.tabletIpad },

  { category: "furniture", seller: 1, title: "3-seater fabric sofa set (dark grey)", description: "Comfortable 3-seater sofa in dark grey fabric, bought last year from a furniture showroom. No sagging or stains — pet-free, smoke-free home.", price: 32000, condition: "used", location: "Dhaka", image: IMG.sofa, featured: true },
  { category: "furniture", seller: 1, title: "Sheesham wood dining table with 6 chairs", description: "Solid sheesham wood dining set for six people. Polished finish, very sturdy. Selling because of a house move — buyer to arrange pickup.", price: 28500, condition: "used", location: "Chattogram", image: IMG.dining },
  { category: "furniture", seller: 1, title: "Fabric armchair with wooden legs", description: "Unused return item in brand-new condition. Soft fabric finish, solid wooden legs. Perfect reading chair for a corner of your room.", price: 9500, condition: "new", location: "Dhaka", image: IMG.armchair, featured: true },
  { category: "furniture", seller: 1, title: "Queen bed frame with hydraulic storage", description: "Queen-size bed with hydraulic storage box underneath. Strong MDF and plywood build, no creaking. Mattress not included.", price: 36000, condition: "used", location: "Khulna", image: IMG.bedroom },
  { category: "furniture", seller: 1, title: "Five-tier wooden bookshelf", description: "Tall five-shelf bookcase in warm wood finish. Holds a full personal library. Minor corner scuff, otherwise like new.", price: 8500, condition: "used", location: "Rajshahi", image: IMG.bookshelf },
  { category: "furniture", seller: 1, title: "Study desk with drawers and cable tray", description: "Compact study desk with two drawers and a cable management tray. Ideal for students and home office setups. Assembly is easy.", price: 12000, condition: "like-new", location: "Dhaka", image: IMG.deskOffice },

  { category: "vehicles", seller: 2, title: "Toyota Axio 2015 family sedan — papers up to date", description: "Well-maintained Axio family car. Octane driven, full service history at an authorised workshop. Tax token and fitness renewed. Genuine buyers only.", price: 1850000, condition: "used", location: "Dhaka", image: IMG.carDriveway, featured: true },
  { category: "vehicles", seller: 2, title: "Imported sports coupe — collector condition", description: "Imported sports coupe with a powerful engine and spotless interior. All documents verified, ready for transfer. Serious buyers may inspect in person.", price: 6850000, condition: "used", location: "Dhaka", image: IMG.carRed },
  { category: "vehicles", seller: 2, title: "Ford Mustang fastback (imported)", description: "Iconic American muscle fastback, imported and registered in Bangladesh. V8 sound, fresh tyres. A true enthusiast machine — no time-wasters please.", price: 9200000, condition: "used", location: "Chattogram", image: IMG.mustang },
  { category: "vehicles", seller: 2, title: "Cruiser motorcycle 350cc — touring ready", description: "Comfortable cruiser motorcycle, perfect for highway touring. Recently serviced with new chain kit and brakes. All papers in my name.", price: 485000, condition: "used", location: "Sylhet", image: IMG.motorcycle },
  { category: "vehicles", seller: 2, title: "Vintage city bicycle — fully serviced", description: "Classic steel-frame city bicycle, fully serviced with new tyres, brake pads and chain. Smooth ride for daily commuting.", price: 14500, condition: "used", location: "Dhaka", image: IMG.bicycle },
  { category: "vehicles", seller: 2, title: "Touring motorcycle with top box and guards", description: "Reliable touring motorcycle with luggage top box, crash guards and phone mount. Engine in excellent shape, mileage around 22,000 km.", price: 365000, condition: "used", location: "Barishal", image: IMG.motorcycleRoad },

  { category: "books", seller: 1, title: "HSC Higher Mathematics textbook set (all papers)", description: "Complete Higher Math set for HSC — first and second paper, including CQ test papers. Highlighted lightly, all equations intact. Essential study material.", price: 1800, condition: "used", location: "Dhaka", image: IMG.bookSingle },
  { category: "books", seller: 1, title: "English novel collection — 5 popular titles", description: "Five well-loved English novels in readable paperbacks. Pages clean, spines unbroken. Great starter library for young readers.", price: 2200, condition: "like-new", location: "Chattogram", image: IMG.booksStack, featured: true },
  { category: "books", seller: 1, title: "JavaScript programming book bundle for learners", description: "Three JavaScript and web-development books with practice exercises. Perfect companion alongside online tutorials. No missing pages.", price: 2500, condition: "used", location: "Dhaka", image: IMG.bookOpen },
  { category: "books", seller: 1, title: "SSC General Science guide book set", description: "SSC science guides and test papers covering physics, chemistry and biology chapters. Marked with important topics — a real help before exams.", price: 950, condition: "used", location: "Rajshahi", image: IMG.library },
  { category: "books", seller: 1, title: "Islamic book collection — seerah and daily duas", description: "Small collection of Islamic books plus a pocket dua book. Neat copies, suitable for gifting as well. Cash on pickup preferred.", price: 1600, condition: "used", location: "Khulna", image: IMG.booksShelf },
  { category: "books", seller: 1, title: "Children's story books bundle (10 books)", description: "Ten colourful story books for children aged 5–10. New-unused gift set with large illustrations. A lovely Eid gift idea.", price: 1200, condition: "new", location: "Dhaka", image: IMG.bookLights },

  { category: "fashion", seller: 1, title: "Running sneakers UK 9 — premium cushion sole", description: "Brand-new running shoes, UK size 9, bought from a Dhaka outlet. Premium cushioning for daily runs. Box and tags included.", price: 6500, condition: "new", location: "Dhaka", image: IMG.sneakersRed, featured: true },
  { category: "fashion", seller: 1, title: "Women's leather handbag with sling strap", description: "Elegant genuine-leather handbag in tan colour, used fewer than five times. Clean inside lining, both straps included. Selling a wardrobe clear-out.", price: 3800, condition: "like-new", location: "Chattogram", image: IMG.handbag },
  { category: "fashion", seller: 1, title: "Men's genuine leather jacket (L)", description: "Classic black leather jacket, size L, worn for one winter season. Zips and lining all perfect. Warm and a proper timeless fit.", price: 4500, condition: "used", location: "Dhaka", image: IMG.leatherJacket },
  { category: "fashion", seller: 1, title: "Classic UV-protection sunglasses", description: "Stylish sunglasses with full UV400 protection. Includes hard case and microfibre cloth. Suitable for men and women.", price: 2200, condition: "new", location: "Dhaka", image: IMG.sunglasses },
  { category: "fashion", seller: 1, title: "Minimalist wristwatch with gift box", description: "Clean minimalist dial watch received as a gift and never worn. Japanese movement, genuine leather strap, presentation box included.", price: 7500, condition: "like-new", location: "Sylhet", image: IMG.watchProduct },
  { category: "fashion", seller: 1, title: "Men's premium formal shirt (slim fit)", description: "Premium cotton formal shirt, slim fit, size M. Worn twice for office events and dry-cleaned since. Crisp white — a wardrobe essential.", price: 2800, condition: "like-new", location: "Dhaka", image: IMG.shirtMan },

  { category: "home-appliances", seller: 0, title: "Double-door refrigerator 320L — frost free", description: "Spacious frost-free refrigerator, cooling perfectly on all shelves. Double doors, large freezer. Selling because we upgraded to a bigger unit.", price: 52000, condition: "used", location: "Dhaka", image: IMG.fridge },
  { category: "home-appliances", seller: 0, title: "Front-load washing machine 7kg (refurbished)", description: "7kg front-load washer, professionally refurbished with tested motor and new belts. Ideal for small families. 3-month service support from our shop.", price: 38000, condition: "refurbished", location: "Chattogram", image: IMG.washingMachines },
  { category: "home-appliances", seller: 0, title: "Espresso coffee machine for home café", description: "Compact espresso machine with milk frother. Used for a few months at a small home setup, fully descaled and cleaned. Barista-style coffee at home.", price: 18500, condition: "like-new", location: "Dhaka", image: IMG.coffeeMachine },
  { category: "home-appliances", seller: 0, title: "Microwave oven 28L with grill function", description: "28-litre microwave with grill combo for baking and reheating. Heats evenly, turntable and tray included. Perfect bachelor and family kitchen helper.", price: 13500, condition: "used", location: "Dhaka", image: IMG.microwave },
  { category: "home-appliances", seller: 0, title: "Electric rice cooker 2.8L with steamer basket", description: "Large-capacity rice cooker (2.8L) with steamer basket and keep-warm mode. Cooks rice for a big family in one go. Barely used spare unit.", price: 4200, condition: "like-new", location: "Narshingdi", image: IMG.kitchenPot },
  { category: "home-appliances", seller: 0, title: "High-speed blender with grinder jar", description: "Powerful blender for smoothies, juices and masala grinding. Two jars included, blades sharp and motor strong. Box available.", price: 6500, condition: "used", location: "Dhaka", image: IMG.blender },
];

// Extra listings that were bought by the demo buyers: inserted as
// "sold" with a delivered order + review each, so the 36 approved
// listings above stay available. monthOffset=0 is the current month.
const SOLD_LISTINGS = [
  { category: "electronics", seller: 0, buyer: 0, monthOffset: 5, rating: 5, title: "Apple iPhone 11 (128GB) — used", description: "iPhone 11 in good nick, battery health 86%. Sold with data cable.", price: 32000, condition: "used", location: "Dhaka", image: IMG.phoneIphone, comment: "Phone exactly as described, battery health better than expected. Smooth deal, thank you!" },
  { category: "electronics", seller: 0, buyer: 1, monthOffset: 1, rating: 4, title: "Apple Watch smartwatch Series 6 (GPS)", description: "Smartwatch with sport and leather straps. No scratches on the screen.", price: 14500, condition: "used", location: "Chattogram", image: IMG.smartwatch, comment: "Watch arrived quickly and pairs perfectly. One small scratch on the strap, otherwise great." },
  { category: "furniture", seller: 1, buyer: 1, monthOffset: 3, rating: 5, title: "Complete bedroom furniture set (queen)", description: "Queen bed, wardrobe and dressing table set from a smoke-free home.", price: 48000, condition: "used", location: "Khulna", image: IMG.bedroom, comment: "The whole set looks just like the photos and feels solid. Delivery help was also arranged kindly." },
  { category: "furniture", seller: 1, buyer: 0, monthOffset: 2, rating: 4, title: "Scandinavian accent chair (white)", description: "Minimal white accent chair, sturdy legs, bought last year.", price: 7000, condition: "used", location: "Dhaka", image: IMG.chairWhite, comment: "Chair is comfortable and matches my room perfectly. Pickup was easy and on time." },
  { category: "vehicles", seller: 2, buyer: 0, monthOffset: 4, rating: 5, title: "Sports motorcycle 160cc — papers clear", description: "160cc sports motorcycle, engine untouched, all papers updated.", price: 245000, condition: "used", location: "Dhaka", image: IMG.motorcycle, comment: "Bike runs beautifully, paperwork transfer was smooth. Highly recommended seller." },
  { category: "vehicles", seller: 2, buyer: 1, monthOffset: 0, rating: 5, title: "Mountain bicycle 21-gear", description: "Lightweight mountain bike with 21 gears and dual disc brakes.", price: 18000, condition: "used", location: "Sylhet", image: IMG.bicycle, comment: "Rides smoothly on both city roads and trails. honest condition report, very happy." },
  { category: "books", seller: 1, buyer: 0, monthOffset: 4, rating: 5, title: "Humayun Ahmed novel collection (8 books)", description: "Eight much-loved Bengali novels, all readable, covers intact.", price: 1500, condition: "used", location: "Dhaka", image: IMG.bookSingle, comment: "All eight books were just as described and packed with care. Reading them all this month!" },
  { category: "books", seller: 1, buyer: 1, monthOffset: 3, rating: 4, title: "Academic textbook bundle Class 9-10", description: "Bangla, English, math and science books for Classes 9-10.", price: 2200, condition: "used", location: "Rajshahi", image: IMG.booksStack, comment: "Books are in good shape and reached me before the new term. Good value for money." },
  { category: "fashion", seller: 1, buyer: 0, monthOffset: 2, rating: 5, title: "Slim-fit stretch jeans (32)", description: "Dark-blue slim jeans, worn twice only. Original brand tags kept.", price: 2600, condition: "like-new", location: "Dhaka", image: IMG.jeans, comment: "Fit is perfect and the fabric quality is excellent. Seller replied quickly too." },
  { category: "fashion", seller: 1, buyer: 1, monthOffset: 5, rating: 4, title: "Leather handbag with long strap", description: "Structured leather handbag in black with gold-tone hardware.", price: 3100, condition: "used", location: "Chattogram", image: IMG.handbag, comment: "Bag looks premium and the strap is adjustable. Delivery took a day extra, but worth it." },
  { category: "home-appliances", seller: 0, buyer: 1, monthOffset: 1, rating: 5, title: "Single-door refrigerator 220L", description: "Compact single-door fridge, cools fast, ideal for bachelors.", price: 24000, condition: "used", location: "Dhaka", image: IMG.fridge, comment: "Cooling is strong and it runs quietly. Exactly what I needed for my flat." },
  { category: "home-appliances", seller: 0, buyer: 0, monthOffset: 0, rating: 5, title: "Semi-auto washing machine 8kg", description: "Twin-tub semi-auto washer for hassle-free home laundry.", price: 18000, condition: "refurbished", location: "Gazipur", image: IMG.washingMachines, comment: "Washer works perfectly after refurbishment. Seller even explained the settings on a call." },
];

const AUTH_BASE = (config.authBaseUrl || process.env.BETTER_AUTH_URL || "http://localhost:3000").replace(/\/$/, "");

function addDays(date, days) {
  const d = new Date(date);
  d.setUTCDate(d.getUTCDate() + days);
  return d;
}

function daysAgo(days) {
  return addDays(new Date(), -days);
}

function monthDate(monthOffset, day) {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - monthOffset, day));
}

async function verifyImages(urls) {
  const unique = [...new Set(urls)];
  const failures = [];
  await Promise.all(
    unique.map(async (url) => {
      try {
        const res = await fetch(url, { redirect: "follow", signal: AbortSignal.timeout(20000) });
        const type = res.headers.get("content-type") || "";
        if (res.body) await res.body.cancel().catch(() => {});
        if (!res.ok || !type.startsWith("image/")) failures.push(`${url} (status ${res.status})`);
      } catch (error) {
        failures.push(`${url} (${error.message})`);
      }
    })
  );
  if (failures.length) {
    throw new Error(`Image verification failed for ${failures.length} URL(s):\n${failures.join("\n")}`);
  }
  return unique.length;
}

async function ensureCategories(db) {
  const counts = { inserted: 0, imageFilled: 0, existing: 0 };
  const bySlug = new Map();
  for (const def of CATEGORY_DEFS) {
    const existing = await db.collection("categories").findOne({ slug: def.slug });
    if (!existing) {
      const now = new Date();
      const res = await db.collection("categories").insertOne({
        name: def.name,
        slug: def.slug,
        description: def.description,
        image: def.image,
        isActive: true,
        createdAt: now,
        updatedAt: now,
      });
      bySlug.set(def.slug, { _id: res.insertedId, ...def });
      counts.inserted += 1;
    } else {
      bySlug.set(def.slug, existing);
      if (!existing.image) {
        await db.collection("categories").updateOne(
          { _id: existing._id },
          { $set: { image: def.image, updatedAt: new Date() } }
        );
        counts.imageFilled += 1;
      } else {
        counts.existing += 1;
      }
    }
  }
  return { bySlug, counts };
}

async function ensureUser(db, def, password) {
  const existing = await db.collection("users").findOne({ email: def.email });
  if (existing) return { id: String(existing._id), doc: existing, created: false };

  const body = {
    name: def.name,
    email: def.email,
    password,
    accountType: def.accountType,
  };
  if (def.phone) body.phone = def.phone;
  if (def.address) body.address = def.address;
  if (def.businessName) body.businessName = def.businessName;
  if (def.businessDescription) body.businessDescription = def.businessDescription;

  let res;
  try {
    res = await fetch(`${AUTH_BASE}/api/auth/sign-up/email`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: AUTH_BASE },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(20000),
    });
  } catch (error) {
    throw new Error(
      `Could not reach Better Auth at ${AUTH_BASE} (${error.message}). Start the client (npm run dev in client/) first.`
    );
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(`Better Auth sign-up failed for ${def.email}: ${data.message || res.status}`);
  }
  const doc = await db.collection("users").findOne({ email: def.email });
  if (!doc) throw new Error(`User ${def.email} was not found after sign-up.`);
  return { id: String(doc._id), doc, created: true };
}

async function ensureApprovedSeller(db, user) {
  if (user.doc.role === "seller" && user.doc.sellerStatus === "approved") return false;
  await db.collection("users").updateOne(
    { _id: new ObjectId(user.id) },
    { $set: { role: "seller", sellerStatus: "approved", updatedAt: new Date() } }
  );
  return true;
}

async function ensureListing(db, def, categoryId, sellerId, extra = {}) {
  const existing = await db.collection("listings").findOne({ title: def.title });
  if (existing) return { doc: existing, created: false };
  const now = extra.createdAt || new Date();
  const doc = {
    title: def.title,
    description: def.description,
    price: def.price,
    categoryId,
    condition: def.condition,
    location: def.location,
    images: [def.image],
    sellerId,
    status: extra.status || "approved",
    sold: Boolean(extra.sold),
    soldAt: extra.soldAt || null,
    soldOrderId: extra.soldOrderId || null,
    isFeatured: Boolean(def.featured),
    views: extra.views || 0,
    createdAt: now,
    updatedAt: now,
  };
  const res = await db.collection("listings").insertOne(doc);
  return { doc: { ...doc, _id: res.insertedId }, created: true };
}

async function ensureSoldOrder(db, def, index, listingDoc, buyer, seller, categoryId) {
  const n = String(index + 1).padStart(3, "0");
  const transactionId = `txn_demo_${n}`;
  const paidAt = monthDate(def.monthOffset, 6 + ((index * 7) % 18));
  const shippedAt = addDays(paidAt, 2);
  const deliveredAt = addDays(paidAt, 5);
  const reviewedAt = addDays(deliveredAt, 2);

  let order = await db.collection("orders").findOne({ transactionId });
  let orderCreated = false;
  if (!order) {
    const orderRes = await db.collection("orders").insertOne({
      buyerId: new ObjectId(buyer.id),
      sellerId: new ObjectId(seller.id),
      listingId: listingDoc._id,
      categoryId,
      listingTitle: def.title,
      listingImage: def.image,
      buyerName: buyer.doc.name,
      sellerName: seller.doc.name,
      amount: def.price,
      currency: "bdt",
      transactionId,
      paymentId: null,
      stripeSessionId: null,
      shippingAddress: {
        fullName: buyer.doc.name,
        phone: buyer.doc.phone || "+8801700000000",
        address: buyer.doc.address || "Dhaka",
        city: def.location,
        postalCode: null,
        country: "Bangladesh",
      },
      status: "delivered",
      paidAt,
      shippedAt,
      deliveredAt,
      cancelledAt: null,
      refundedAt: null,
      createdAt: paidAt,
      updatedAt: deliveredAt,
    });
    order = { _id: orderRes.insertedId };
    orderCreated = true;

    const payRes = await db.collection("payments").insertOne({
      orderId: order._id,
      buyerId: new ObjectId(buyer.id),
      sellerId: new ObjectId(seller.id),
      listingId: listingDoc._id,
      listingTitle: def.title,
      amount: def.price,
      currency: "bdt",
      transactionId,
      stripeSessionId: `cs_test_demo_${n}`,
      stripePaymentIntentId: `pi_test_demo_${n}`,
      refundId: null,
      status: "paid",
      paidAt,
      refundedAt: null,
      createdAt: paidAt,
      updatedAt: paidAt,
    });
    await db.collection("orders").updateOne(
      { _id: order._id },
      { $set: { paymentId: payRes.insertedId, stripeSessionId: `cs_test_demo_${n}` } }
    );
  }

  // Link the demo listing to this order only if it has no link yet.
  const current = await db.collection("listings").findOne({ _id: listingDoc._id });
  if (current && !current.soldOrderId) {
    await db.collection("listings").updateOne(
      { _id: listingDoc._id },
      { $set: { status: "sold", sold: true, soldAt: deliveredAt, soldOrderId: order._id, updatedAt: deliveredAt } }
    );
  }

  let reviewCreated = false;
  const existingReview = await db.collection("reviews").findOne({ orderId: order._id });
  if (!existingReview) {
    await db.collection("reviews").insertOne({
      listingId: listingDoc._id,
      orderId: order._id,
      buyerId: new ObjectId(buyer.id),
      buyerName: buyer.doc.name,
      sellerId: new ObjectId(seller.id),
      rating: def.rating,
      comment: def.comment,
      createdAt: reviewedAt,
      updatedAt: reviewedAt,
    });
    reviewCreated = true;
  }

  return { orderCreated, reviewCreated };
}

async function main() {
  const password = process.env.DEMO_PASSWORD || "";
  if (!password || password.length < 6 || !/[A-Z]/.test(password) || !/[a-z]/.test(password)) {
    throw new Error(
      "DEMO_PASSWORD is not set (or does not meet the password policy) in server/.env. Set it to the shared demo password (min 6 chars, one uppercase, one lowercase) and re-run."
    );
  }

  const connected = await connectDB();
  if (!connected) throw new Error("Could not connect to MongoDB. Check MONGODB_URI in server/.env.");
  const db = getDb();
  await ensureIndexes();

  // 1) Verify every image URL loads before inserting anything.
  const allImageUrls = [
    ...CATEGORY_DEFS.map((c) => c.image),
    ...AVAILABLE_LISTINGS.map((l) => l.image),
    ...SOLD_LISTINGS.map((l) => l.image),
  ];
  const verifiedImages = await verifyImages(allImageUrls);
  console.log(`Images verified: ${verifiedImages} unique URLs load OK.`);

  // 2) Categories (insert missing, fill missing image only).
  const { bySlug, counts: categoryCounts } = await ensureCategories(db);
  console.log(
    `Categories: ${categoryCounts.inserted} inserted, ${categoryCounts.imageFilled} image(s) filled, ${categoryCounts.existing} already complete.`
  );

  // 3) Demo users through Better Auth, then approve the sellers.
  const users = [];
  for (const def of DEMO_USERS) {
    users.push(await ensureUser(db, def, password));
  }
  const sellers = users.slice(0, 3);
  const buyers = users.slice(3);
  let approvedNow = 0;
  for (const seller of sellers) {
    if (await ensureApprovedSeller(db, seller)) approvedNow += 1;
  }
  const usersCreated = users.filter((u) => u.created).length;
  console.log(
    `Users: ${usersCreated} created via Better Auth, ${users.length - usersCreated} already existed; sellers approved now: ${approvedNow} (total demo sellers: 3, buyers: 2).`
  );
  for (const u of users) console.log(`- ${u.doc.email} (${u.doc.accountType === "sell" || u.doc.role === "seller" ? "seller" : "buyer"})`);

  // 4) 36 available approved listings (6 per category, 8 featured).
  let availableInserted = 0;
  let availableExisting = 0;
  for (let i = 0; i < AVAILABLE_LISTINGS.length; i += 1) {
    const def = AVAILABLE_LISTINGS[i];
    const category = bySlug.get(def.category);
    const seller = sellers[def.seller];
    const { created } = await ensureListing(db, def, category._id, new ObjectId(seller.id), {
      createdAt: daysAgo(2 + ((i * 37) % 150)),
      views: 15 + ((i * 173) % 900),
    });
    if (created) availableInserted += 1;
    else availableExisting += 1;
  }
  console.log(`Available listings: ${availableInserted} inserted, ${availableExisting} already existed (36 expected).`);

  // 5) Sold listings + delivered paid orders + reviews (last 6 months).
  let soldInserted = 0;
  let ordersInserted = 0;
  let reviewsInserted = 0;
  for (let i = 0; i < SOLD_LISTINGS.length; i += 1) {
    const def = SOLD_LISTINGS[i];
    const category = bySlug.get(def.category);
    const seller = sellers[def.seller];
    const buyer = buyers[def.buyer];
    const paidAt = monthDate(def.monthOffset, 6 + ((i * 7) % 18));
    const { doc: listingDoc, created } = await ensureListing(db, def, category._id, new ObjectId(seller.id), {
      createdAt: addDays(paidAt, -12),
      views: 40 + ((i * 211) % 700),
      status: "sold",
      sold: true,
      soldAt: addDays(paidAt, 5),
    });
    if (created) soldInserted += 1;
    const result = await ensureSoldOrder(db, def, i, listingDoc, buyer, seller, category._id);
    if (result.orderCreated) ordersInserted += 1;
    if (result.reviewCreated) reviewsInserted += 1;
  }
  console.log(`Sold listings: ${soldInserted} inserted. Orders inserted: ${ordersInserted}. Reviews inserted: ${reviewsInserted}.`);

  // 6) Final demo-only tallies from the database itself.
  const demoTitles = [...AVAILABLE_LISTINGS, ...SOLD_LISTINGS].map((l) => l.title);
  const demoListings = await db.collection("listings").countDocuments({ title: { $in: demoTitles } });
  const demoAvailable = await db.collection("listings").countDocuments({
    title: { $in: AVAILABLE_LISTINGS.map((l) => l.title) },
    status: "approved",
  });
  const demoFeatured = await db.collection("listings").countDocuments({
    title: { $in: AVAILABLE_LISTINGS.map((l) => l.title) },
    isFeatured: true,
  });
  const demoOrders = await db.collection("orders").countDocuments({ transactionId: /^txn_demo_/ });
  const demoReviews = await db.collection("reviews").countDocuments({
    orderId: { $in: await db.collection("orders").find({ transactionId: /^txn_demo_/ }).project({ _id: 1 }).toArray().then((rows) => rows.map((r) => r._id)) },
  });
  const perCategory = [];
  for (const slug of bySlug.keys()) {
    const n = await db.collection("listings").countDocuments({
      categoryId: bySlug.get(slug)._id,
      title: { $in: demoTitles },
      status: "approved",
    });
    perCategory.push(`${slug}:${n}`);
  }
  console.log(
    `Summary: demo listings=${demoListings} (available=${demoAvailable}, featured=${demoFeatured}), per-category available ${perCategory.join(", ")}, demo orders=${demoOrders}, demo reviews=${demoReviews}.`
  );
}

if (require.main === module) {
  main()
    .catch((error) => {
      console.error("Demo seed failed:", error.message);
      process.exitCode = 1;
    })
    .finally(async () => {
      await closeDB();
    });
}

module.exports = { CATEGORY_DEFS, DEMO_USERS, AVAILABLE_LISTINGS, SOLD_LISTINGS };
