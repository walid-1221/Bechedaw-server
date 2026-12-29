# Bechedaw.com — Server (Assignment 10)

Express + MongoDB (official native driver, no Mongoose) API server for
Bechedaw.com, with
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
- Categories and listings — see below
- Seller applications, admin seller management, notifications — see below

## Categories

Categories live in the `categories` collection: `name`, `slug`
(generated from the name), `description`, `image`, timestamps.
Public responses include `listingCount` (approved listings only).

| Endpoint | Access | Description |
| --- | --- | --- |
| `GET /api/categories` | public | List all categories |
| `GET /api/categories/:id` | public | Details by ObjectId or slug |
| `POST /api/categories` | admin | Create (`name` required; duplicate name → 409) |
| `PATCH` / `PUT /api/categories/:id` | admin | Update name/description/image (slug regenerates on rename) |
| `DELETE /api/categories/:id` | admin | Delete; **409 while any listings exist in it** |

## Listings

Listing fields: `title`, `description`, `price`, `categoryId`,
`condition` (`new` | `used` | `refurbished`), `location`, `images`
(array of http(s) URLs, max 10; a single `image` URL is also accepted
on input), `sellerId`, `status` (`pending` | `approved` | `rejected`),
`featured`, `views`, timestamps. All input is validated (400 on
invalid values); `sellerId`, `status`, `featured` and `views` in a
request body are always ignored — they are set by the server.

| Endpoint | Access | Description |
| --- | --- | --- |
| `POST /api/listings` | approved seller | Create with `status: "pending"`; `sellerId` from token |
| `GET /api/listings` | public | Approved only; see query params below |
| `GET /api/listings/:id` | public (+ owner/admin preview) | Approved only; counts a view (owner previews don't count) |
| `PATCH` / `PUT /api/listings/:id` | owner | Edit own listing |
| `DELETE /api/listings/:id` | owner | Delete own listing |
| `GET /api/my-listings` (alias `/api/listings/my`) | signed-in | Own listings, all statuses |
| `GET /api/admin/listings` (alias `/api/listings/admin`) | admin | All listings, all statuses |
| `PATCH /api/listings/:id/approve` | admin | Set status `approved`; **notifies the seller** (`listing_approved`) |
| `PATCH /api/listings/:id/reject` | admin | Set status `rejected`; **notifies the seller** (`listing_rejected`) |
| `PATCH /api/listings/:id/feature` | admin | Feature (approved only; body `{featured:false}` unfeatures) |
| `PATCH /api/listings/:id/unfeature` | admin | Remove featured flag |
| `DELETE /api/listings/:id/remove` | admin | Remove any listing |

Public list query params (all MongoDB queries): `search` (alias `q`;
case-insensitive match on title **or** description), `category`
(ObjectId or slug; also `categoryId`/`categorySlug`), `minPrice`,
`maxPrice`, `condition`, `location` (case-insensitive substring),
`sort` = `price-asc` | `price-desc` | `newest` | `oldest` | `views`,
`page` (default 1), `limit` (default 20, max 100). Responses include
`pagination: { page, limit, total, totalPages }`. Owner/admin lists
additionally accept a validated `status` filter (admin list also
`sellerId`).

To become an approved seller or an admin (no admin UI in this
assignment): set `sellerStatus: "approved"` / `role: "admin"` on the
user document in the `users` collection in MongoDB.

## Seller applications & seller management

A logged-in user applies from **Become a Seller**
(`/dashboard/user/become-seller` in the client). Applications are
stored in `sellerApplications` as `{ userId, businessName,
businessDescription, documentImage, status, reviewedBy, reviewedAt,
rejectionReason, createdAt, updatedAt }`.

| Endpoint | Access | Description |
| --- | --- | --- |
| `POST /api/seller-applications` | logged-in | Submit (`businessName`, `businessDescription`, `documentImage` URL — `nidImage` also accepted). One **pending** application per user (409 on duplicate; also 409 if already an approved seller) |
| `GET /api/seller-applications/me` | logged-in | My applications (`data` = latest, `applications` = all mine) |
| `GET /api/seller-applications/:id` | owner / admin | One application |
| `GET /api/seller-applications` | admin | List all (filters: `status`, `userId`; paginated) |
| `PATCH /api/seller-applications/:id/approve` | admin | Approve → user becomes `role: "seller"`, `sellerStatus: "approved"` |
| `PATCH /api/seller-applications/:id/reject` | admin | Reject (optional `{reason}`) → buyer stays `role: "user"` |
| `PATCH /api/admin/sellers/:userId/approve` | admin | Approve a seller who registered as pending |
| `PATCH /api/admin/sellers/:userId/reject` | admin | Reject a pending seller (returns them to buyer; optional `{reason}`) |
| `PATCH /api/admin/users/:userId/promote-to-seller` | admin | Promote any user (except admins / existing approved sellers) directly to approved seller; resolves a pending application if one exists |
| `GET /api/admin/users` | admin | User list for seller management (`search` name/email, `role`, `sellerStatus` filters, paginated) |
| `GET /api/notifications/me` (alias `/api/notifications`) | logged-in | My notifications, newest first (+ `unreadCount`) |
| `PATCH /api/notifications/:id/read` | logged-in (owner) | Mark one of my notifications read |

Every approve/reject/promote decision saves `reviewedBy` (admin user
id) and `reviewedAt` (on the application; as `sellerReviewedBy` /
`sellerReviewedAt` on the user for the seller-management endpoints),
updates the user record, and creates a `notifications` document
(`seller_application_approved`, `seller_application_rejected`,
`seller_approved`, `seller_rejected`, or `promoted_to_seller`).
Reviewing an already-reviewed application or acting on a user who is
not a pending seller returns 409.

## Seed the 6 starter categories

With `MONGODB_URI` set in `server/.env` (see `.env.example`), from the
**`server/` directory**:

```bash
npm run seed:categories
# equivalent: npm run seed
# or directly: node src/seed/seedCategories.js
```

This upserts Electronics, Fashion, Home & Living, Vehicles,
Books & Media, and Sports & Outdoors by slug, so running it again is
safe (it updates instead of duplicating). It prints each category with
its approved-listing count when done. To run before any user exists is
fine — categories don't depend on users.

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
