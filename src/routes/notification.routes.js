const express = require("express");
const { verifyAuth } = require("../middleware/auth");
const { httpError } = require("../utils/httpError");
const { isObjectIdString, paginationMeta, parsePagination } = require("../utils/validate");
const Notification = require("../models/Notification");

const router = express.Router();

// GET /api/notifications/me (alias: GET /api/notifications)
async function listMyNotifications(req, res, next) {
  try {
    const pagination = parsePagination(req.query);
    const { docs, total, unread } = await Notification.listForUser(req.user.id, pagination);
    res.status(200).json({
      success: true,
      data: docs.map(Notification.serializeNotification),
      pagination: paginationMeta(total, pagination),
      unreadCount: unread,
    });
  } catch (error) {
    next(error);
  }
}
router.get("/notifications/me", verifyAuth, listMyNotifications);
router.get("/notifications", verifyAuth, listMyNotifications);

// PATCH /api/notifications/:id/read — mark one of my notifications read
router.patch("/notifications/:id/read", verifyAuth, async (req, res, next) => {
  try {
    if (!isObjectIdString(req.params.id)) {
      throw httpError(400, "Invalid notification id.");
    }
    const updated = await Notification.markRead(req.params.id, req.user.id);
    if (!updated) throw httpError(404, "Notification not found.");
    res.status(200).json({
      success: true,
      data: Notification.serializeNotification(updated),
    });
  } catch (error) {
    next(error);
  }
});

module.exports = router;
