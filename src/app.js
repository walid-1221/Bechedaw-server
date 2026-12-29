const express = require("express");
const cors = require("cors");
const config = require("./config/env");
const { connectDB } = require("./config/db");
const healthRoutes = require("./routes/health.routes");
const userRoutes = require("./routes/user.routes");
const categoryRoutes = require("./routes/category.routes");
const listingRoutes = require("./routes/listing.routes");
const sellerApplicationRoutes = require("./routes/sellerApplication.routes");
const orderRoutes = require("./routes/order.routes");
const reviewRoutes = require("./routes/review.routes");
const wishlistRoutes = require("./routes/wishlist.routes");
const analyticsRoutes = require("./routes/analytics.routes");
const aiRoutes = require("./routes/ai.routes");
const notificationRoutes = require("./routes/notification.routes");
const { ensureIndexes } = require("./models/indexes");
const { notFound, errorHandler } = require("./middleware/errorHandler");

const app = express();

// CORS: only allow the client origin(s) listed in CLIENT_URL.
// Requests without an Origin header (curl, Postman, servers) are allowed.
app.use(
  cors({
    origin(origin, callback) {
      if (!origin) {
        return callback(null, true);
      }
      if (
        config.clientOrigins.includes("*") ||
        config.clientOrigins.includes(origin)
      ) {
        return callback(null, true);
      }
      const error = new Error(`CORS: Origin ${origin} is not allowed`);
      error.statusCode = 403;
      return callback(error);
    },
    credentials: true,
  })
);

app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Make sure MongoDB is connected before handling a request.
// Locally this is immediate after startup; on Vercel it connects on the
// first request of a warm serverless instance and reuses the connection.
app.use(async (req, res, next) => {
  if (await connectDB()) {
    await ensureIndexes();
  }
  next();
});

app.get("/", (req, res) => {
  res.status(200).json({
    success: true,
    message: "Assignment 10 server is running",
    health: "/health",
    apiHealth: "/api/health",
  });
});

// GET /health and GET /api/health
app.use("/", healthRoutes);
app.use("/api", healthRoutes);

// GET /api/me (JWT via JWKS + user loaded from MongoDB)
app.use("/api", userRoutes);

// Categories and listings
app.use("/api", categoryRoutes);
app.use("/api", listingRoutes);

// Seller applications, admin seller management, notifications
app.use("/api", sellerApplicationRoutes);
app.use("/api", notificationRoutes);

// Orders, Stripe checkout callbacks, payments
app.use("/api", orderRoutes);

// Reviews
app.use("/api", reviewRoutes);

// Wishlist
app.use("/api", wishlistRoutes);

// Dashboard analytics (aggregation pipelines, role-scoped)
app.use("/api", analyticsRoutes);

// Bechedaw Assistant (Gemini)
app.use("/api", aiRoutes);

// Central error handling (404s first, then the error handler itself).
app.use(notFound);
app.use(errorHandler);

module.exports = app;
