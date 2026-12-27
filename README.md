# Assignment 10 — Server

Express + MongoDB (Mongoose) API with CORS, dotenv, a central error
handler, and `GET /health`. Runs locally with `npm run dev` and on
Vercel as a serverless function via `api/index.js` + `vercel.json`.

## Run locally

```bash
npm install
copy .env.example .env   # Windows; on macOS/Linux: cp .env.example .env
npm run dev
```

Then open http://localhost:5000/health (or `/api/health`).

## Environment

| Variable | Local value | Production (Vercel) |
| --- | --- | --- |
| `PORT` | `5000` | Not used by Vercel; leave unset or keep `5000` |
| `NODE_ENV` | `development` | `production` |
| `MONGODB_URI` | `mongodb://localhost:27017/assignment10` (needs local MongoDB) or your Atlas URI | Your MongoDB Atlas SRV URI |
| `CLIENT_URL` | `http://localhost:3000` | `https://<your-client-domain>.vercel.app` (comma-separate several origins if needed) |

For Atlas: create a cluster, a database user, and allow network access
from `0.0.0.0/0` (Vercel functions have dynamic IPs), then copy the SRV
connection string and replace `<username>`, `<password>` and the database
name. URL-encode special characters in the password.

`GET /health` returns `"database": "connected"` once MongoDB is reachable;
`"disconnected"` means the URI/network is wrong, even though the server
itself responds.

## Routes

- `GET /` — service info
- `GET /health` and `GET /api/health` — health check

Unknown routes and errors go through the central handler in
`src/middleware/errorHandler.js`, which returns JSON such as
`{ "success": false, "message": "Not Found - /nope" }`.

## Deploy on Vercel

1. Push this folder as its own GitHub repository.
2. In Vercel: **Add New → Project**, import that repository.
3. Framework preset: **Other**, Root Directory: `./`. Leave the build
   command/output settings at their defaults — `vercel.json` rewrites all
   traffic to `api/index.js`.
4. Add `MONGODB_URI`, `CLIENT_URL` and `NODE_ENV=production` under
   **Settings → Environment Variables**, then deploy.
5. Deploy the client, then set this project's `CLIENT_URL` to the client
   domain and redeploy this project so browser calls are allowed by CORS.
6. Verify `https://<your-server-domain>/health` shows
   `"database": "connected"`.
