const app = require("./app");
const config = require("./config/env");
const { connectDB } = require("./config/db");

// Local / traditional server entry point (`npm run dev` or `npm start`).
// On Vercel this file is not used; api/index.js exports the app instead.
async function start() {
  const connected = await connectDB();

  app.listen(config.port, () => {
    console.log(`Server running at http://localhost:${config.port}`);
    console.log(`Health check:  http://localhost:${config.port}/health`);
    if (!connected) {
      console.log(
        "Running without a database connection - see the warning above."
      );
    }
  });
}

start();
