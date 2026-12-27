const config = require("../config/env");

// Any route that did not match above ends up here.
function notFound(req, res, next) {
  const error = new Error(`Not Found - ${req.originalUrl}`);
  error.statusCode = 404;
  next(error);
}

// Central error handler. Express recognises it by its 4 arguments, so
// `next` must stay even though it is not used directly.
// eslint-disable-next-line no-unused-vars
function errorHandler(err, req, res, next) {
  const statusCode = err.statusCode || 500;

  res.status(statusCode).json({
    success: false,
    message: err.message || "Internal Server Error",
    ...(config.nodeEnv === "development" && { stack: err.stack }),
  });
}

module.exports = { notFound, errorHandler };
