const express = require("express");
const { verifyAuth } = require("../middleware/auth");

const router = express.Router();

// GET /api/me — the signed-in user as loaded from MongoDB by verifyAuth
// (JWT verified via JWKS, banned users blocked). Mounted at /api in app.js.
router.get("/me", verifyAuth, (req, res) => {
  res.status(200).json({
    success: true,
    user: req.user,
  });
});

module.exports = router;
