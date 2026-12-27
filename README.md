# Assignment 10 — Server

Express + MongoDB (official native driver, no Mongoose) API with
CORS, dotenv, a central error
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
| `BETTER_AUTH_URL` | `http://localhost:3000` | `https://<your-client-domain>.vercel.app` (must match the client's exactly; JWKS is read from `{BETTER_AUTH_URL}/api/auth/jwks`) |
| `AUTH_JWKS_URL` (optional) | — | Override only if JWKS is hosted elsewhere |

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
- `GET /api/me` — current user (requires `Authorization: Bearer <jwt>`)

## Authentication & authorization

Better Auth runs in the client app and issues JWTs (JWT plugin). This
server verifies them in `src/middleware/auth.js`:

1. `verifyAuth` — verifies the Bearer JWT signature against the remote
   JWKS (`jose`) including issuer/audience/expiry, loads the user from
   the shared MongoDB **`users`** collection (Better Auth's table, read
   with the native driver in `src/models/User.js`), blocks banned users
   (`isBanned: true` with a future/no `banExpires` → 403), and sets
   `req.user` to a serialized allow-listed object (`id, name, email,
   emailVerified, profileImage, phone, address, businessName,
   businessDescription, wishlist, role, sellerStatus, isBanned,
   banReason, banExpires, createdAt, updatedAt`).
   Missing/invalid/expired token or unknown user → 401.
2. `requireRole(...roles)` — role guard checked against the DB-loaded
   user, e.g. `router.delete("/x", verifyAuth, requireRole("admin"), …)`.
   → 403 when the role doesn't match.
3. `requireApprovedSeller` — seller-only actions: requires
   `role: "seller"` **and** `sellerStatus: "approved"` (sellers register
   as `pending`). → 403 for buyers and pending/rejected sellers.
4. `optionalAuth` — same verification, but anonymous requests continue
   with `req.user = null`.

Authorization always uses the freshly loaded DB record, never role
claims from the token. There is no approve/ban UI in this assignment:
approve a seller or ban a user by setting `sellerStatus` / `isBanned`,
`banReason`, `banExpires` on the user document in MongoDB.

Unknown routes and errors go through the central handler in
`src/middleware/errorHandler.js`, which returns JSON such as
`{ "success": false, "message": "Not Found - /nope" }`.

## Deploy on Vercel

1. Push this folder as its own GitHub repository.
2. In Vercel: **Add New → Project**, import that repository.
3. Framework preset: **Other**, Root Directory: `./`. Leave the build
   command/output settings at their defaults — `vercel.json` rewrites all
   traffic to `api/index.js`.
4. Add `MONGODB_URI`, `CLIENT_URL`, `BETTER_AUTH_URL` and
   `NODE_ENV=production` under **Settings → Environment Variables**, then deploy.
5. Deploy the client, then set this project's `CLIENT_URL` **and**
   `BETTER_AUTH_URL` to the client domain, set the client's
   `BETTER_AUTH_URL` to its own domain too, and redeploy both projects
   so browser calls are allowed by CORS and JWT issuer/JWKS match.
6. Verify `https://<your-server-domain>/health` shows
   `"database": "connected"`.
