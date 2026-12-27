const express = require("express");
const config = require("../config/env");
const { getDbStatus } = require("../config/db");

const router = express.Router();

// Mounted at both "/" and "/api" in app.js, so this serves
// GET /health and GET /api/health.
router.get("/health", (req, res) => {
  res.status(200).json({
    success: true,
    status: "ok",
    message: "Server is healthy",
    database: getDbStatus(),
    environment: config.nodeEnv,
    timestamp: new Date().toISOString(),
    uptime: process.uptime(),
  });
});

module.exports = router;
