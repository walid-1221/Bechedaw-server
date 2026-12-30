const express = require("express");
const { ObjectId } = require("mongodb");
const { verifyAuth, requireRole } = require("../middleware/auth");
const { httpError } = require("../utils/httpError");
const { getDb } = require("../config/db");
const Order = require("../models/Order");
const Listing = require("../models/Listing");
const Review = require("../models/Review");
const SellerApplication = require("../models/SellerApplication");
const User = require("../models/User");

const router = express.Router();

// Revenue counts only paid, not-refunded orders: an order reaches
// confirmed/shipped/delivered only after payment succeeds, so these
// statuses are exactly the paid ones (pending/cancelled/refunded excluded).
const PAID_ORDER_STATUSES = ["confirmed", "shipped", "delivered"];
const TREND_MONTHS = 6;

function requireDb() {
  const db = getDb();
  if (!db) throw httpError(503, "Database is not connected.");
  return db;
}

function lastMonthKeys(count = TREND_MONTHS) {
  const keys = [];
  const now = new Date();
  for (let i = count - 1; i >= 0; i -= 1) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
    keys.push(`${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`);
  }
  return keys;
}

/** Zero-fill a [{month, ...}] series for the last N months (server-side). */
function zeroFillMonths(rows, build) {
  const byMonth = new Map(rows.map((row) => [row.month, row]));
  return lastMonthKeys().map((month) => build(month, byMonth.get(month)));
}

async function monthlyRevenue(match) {
  const rows = await Order.collection()
    .aggregate([
      { $match: { ...match, status: { $in: PAID_ORDER_STATUSES }, paidAt: { $ne: null } } },
      {
        $group: {
          _id: { $dateToString: { format: "%Y-%m", date: "$paidAt" } },
          revenue: { $sum: "$amount" },
        },
      },
      { $project: { _id: 0, month: "$_id", revenue: 1 } },
      { $sort: { month: 1 } },
    ])
    .toArray();

  return zeroFillMonths(rows, (month, row) => ({
    month,
    revenue: row ? row.revenue : 0,
  }));
}

async function monthlyCount(collectionName, match, dateField = "createdAt") {
  const rows = await requireDb()
    .collection(collectionName)
    .aggregate([
      { $match: match },
      {
        $group: {
          _id: { $dateToString: { format: "%Y-%m", date: `$${dateField}` } },
          count: { $sum: 1 },
        },
      },
      { $project: { _id: 0, month: "$_id", count: 1 } },
      { $sort: { month: 1 } },
    ])
    .toArray();

  return zeroFillMonths(rows, (month, row) => ({
    month,
    count: row ? row.count : 0,
  }));
}

async function listingsStats(match = {}) {
  const rows = await Listing.collection()
    .aggregate([
      { $match: match },
      { $group: { _id: { status: "$status", sold: "$sold" }, count: { $sum: 1 } } },
    ])
    .toArray();

  const stats = { active: 0, pending: 0, sold: 0, total: 0 };
  for (const row of rows) {
    stats.total += row.count;
    if (row._id.status === "pending") stats.pending += row.count;
    if (row._id.sold === true) stats.sold += row.count;
    else if (row._id.status === "approved") stats.active += row.count;
  }
  return stats;
}

async function ordersStats(match = {}) {
  const rows = await Order.collection()
    .aggregate([
      { $match: match },
      { $group: { _id: "$status", count: { $sum: 1 }, revenue: { $sum: "$amount" } } },
    ])
    .toArray();

  let total = 0;
  let revenue = 0;
  for (const row of rows) {
    total += row.count;
    if (PAID_ORDER_STATUSES.includes(row._id)) revenue += row.revenue;
  }
  return { total, revenue };
}

// ---------------------------------------------------------------------------
// Admin analytics
// ---------------------------------------------------------------------------

router.get("/analytics/admin", verifyAuth, requireRole("admin"), async (req, res, next) => {
  try {
    const db = requireDb();

    const [userRows, listingStats, orderStats, monthlyRevenueRows, listingTrend, orderTrend, popularCategories, applicationRows, approvalRows, categoryTotalRows] =
      await Promise.all([
        User.collection().aggregate([
          { $group: { _id: { role: "$role", sellerStatus: "$sellerStatus" }, count: { $sum: 1 } } },
        ]).toArray(),
        listingsStats(),
        ordersStats(),
        monthlyRevenue({}),
        monthlyCount("listings", {}),
        monthlyCount("orders", {}),
        Listing.collection()
          .aggregate([
            { $group: { _id: "$categoryId", count: { $sum: 1 } } },
            {
              $lookup: {
                from: "categories",
                localField: "_id",
                foreignField: "_id",
                as: "category",
              },
            },
            { $unwind: "$category" },
            {
              $project: {
                _id: 0,
                categoryId: "$_id",
                name: "$category.name",
                slug: "$category.slug",
                count: 1,
              },
            },
            { $sort: { count: -1, name: 1 } },
            { $limit: 6 },
          ])
          .toArray(),
        SellerApplication.collection()
          .aggregate([{ $group: { _id: "$status", count: { $sum: 1 } } }])
          .toArray(),
        SellerApplication.collection()
          .aggregate([
            { $match: { status: { $in: ["approved", "rejected"] }, reviewedAt: { $ne: null } } },
            {
              $group: {
                _id: {
                  month: { $dateToString: { format: "%Y-%m", date: "$reviewedAt" } },
                  status: "$status",
                },
                count: { $sum: 1 },
              },
            },
            {
              $project: {
                _id: 0,
                month: "$_id.month",
                status: "$_id.status",
                count: 1,
              },
            },
            { $sort: { month: 1 } },
          ])
          .toArray(),
        db.collection("categories")
          .aggregate([{ $group: { _id: null, total: { $sum: 1 } } }])
          .toArray(),
      ]);

    let usersTotal = 0;
    let sellersPending = 0;
    let sellersApproved = 0;
    for (const row of userRows) {
      usersTotal += row.count;
      const role = row._id.role || "user";
      if (role === "seller" && row._id.sellerStatus === "pending") sellersPending += row.count;
      if (role === "seller" && row._id.sellerStatus === "approved") sellersApproved += row.count;
    }

    const pendingSellerApplications =
      applicationRows.find((row) => row._id === "pending")?.count || 0;

    const approvalByMonth = new Map();
    for (const row of approvalRows) {
      if (!approvalByMonth.has(row.month)) approvalByMonth.set(row.month, { approved: 0, rejected: 0 });
      approvalByMonth.get(row.month)[row.status] = row.count;
    }
    const approvalTrend = lastMonthKeys().map((month) => ({
      month,
      approved: approvalByMonth.get(month)?.approved || 0,
      rejected: approvalByMonth.get(month)?.rejected || 0,
    }));

    res.status(200).json({
      success: true,
      data: {
        users: {
          total: usersTotal,
          sellersPending,
          sellersApproved,
        },
        listings: listingStats,
        orders: { total: orderStats.total },
        revenue: { total: orderStats.revenue },
        categoriesTotal: categoryTotalRows[0]?.total || 0,
        monthlyRevenue: monthlyRevenueRows,
        listingTrend,
        orderTrend,
        popularCategories: popularCategories.map((row) => ({
          categoryId: String(row.categoryId),
          name: row.name,
          slug: row.slug,
          count: row.count,
        })),
        pendingSellerApplications,
        approvalTrend,
      },
    });
  } catch (error) {
    next(error);
  }
});

// ---------------------------------------------------------------------------
// Seller analytics (scoped to the token's user)
// ---------------------------------------------------------------------------

router.get("/analytics/seller", verifyAuth, requireRole("seller"), async (req, res, next) => {
  try {
    const sellerId = new ObjectId(req.user.id);

    const [listingStats, orderStats, monthlyRevenueRows, pendingShipmentsRows, recentOrders] =
      await Promise.all([
        listingsStats({ sellerId }),
        ordersStats({ sellerId }),
        monthlyRevenue({ sellerId }),
        Order.collection()
          .aggregate([
            { $match: { sellerId, status: "confirmed" } },
            { $group: { _id: null, count: { $sum: 1 } } },
          ])
          .toArray(),
        Order.listOrders({ sellerId }, { skip: 0, limit: 5 }),
      ]);

    res.status(200).json({
      success: true,
      data: {
        listings: listingStats,
        ordersReceived: orderStats.total,
        revenue: { total: orderStats.revenue },
        pendingShipments: pendingShipmentsRows[0]?.count || 0,
        monthlyRevenue: monthlyRevenueRows,
        recentOrders: recentOrders.docs.map(Order.serializeOrder),
      },
    });
  } catch (error) {
    next(error);
  }
});

// ---------------------------------------------------------------------------
// Buyer analytics (scoped to the token's user)
// ---------------------------------------------------------------------------

router.get("/analytics/buyer", verifyAuth, async (req, res, next) => {
  try {
    const buyerId = new ObjectId(req.user.id);

    const [orderStats, wishlistRows, recentOrders, recentReviews, monthlySpendingRows] = await Promise.all([
      ordersStats({ buyerId }),
      User.collection()
        .aggregate([
          { $match: { _id: buyerId } },
          { $project: { _id: 0, wishlistCount: { $size: { $ifNull: ["$wishlist", []] } } } },
        ])
        .toArray(),
      Order.listOrders({ buyerId }, { skip: 0, limit: 5 }),
      Review.listReviews({ buyerId }, { skip: 0, limit: 5 }),
      // Monthly spending: MongoDB aggregation over this buyer's paid
      // (confirmed/shipped/delivered, not refunded) orders, grouped by
      // paidAt month and zero-filled server-side for the last 6 months.
      monthlyRevenue({ buyerId }),
    ]);

    res.status(200).json({
      success: true,
      data: {
        totalOrders: orderStats.total,
        amountSpent: orderStats.revenue,
        monthlySpending: monthlySpendingRows,
        wishlistCount: wishlistRows[0]?.wishlistCount || 0,
        recentOrders: recentOrders.docs.map(Order.serializeOrder),
        recentReviews: recentReviews.docs.map(Review.serializeReview),
      },
    });
  } catch (error) {
    next(error);
  }
});

module.exports = router;
