// Vercel serverless entry point.
// Vercel invokes this exported Express app for every request matched by
// the rewrites in vercel.json. The app's middleware connects to MongoDB
// (reusing the cached connection on warm instances), so no listen() here.
const app = require("../src/app");

module.exports = app;
