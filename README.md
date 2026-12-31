# Bechedaw.com — Server (Assignment 10)

Express + MongoDB (official native driver, no Mongoose) API server for
Bechedaw.com, with CORS, dotenv, a central error handler, and
`GET /health`. Runs locally with `npm run dev` and on Vercel as a
serverless function via `api/index.js` + `vercel.json`.

**Live URL:** `https://<your-live-server-url>` — *placeholder until the
production deployment exists; replace with the real Vercel URL after
deploying (see “Deploy on Vercel” below).*

**Purpose:** Backend for the Bechedaw.com marketplace — authentication
verification, categories/listings, seller applications, Stripe (BDT)
orders and refunds, reviews, wishlist, notifications, dashboard
analytics (MongoDB aggregations) and the Gemini-powered assistant API.

**Key features:**

- JWT/JWKS auth verification with role, approved-seller and ban guards (roles always loaded fresh from MongoDB)
- Categories + listings CRUD with search, filters, sorting, pagination and admin moderation (approve/reject/feature)
- Seller applications and admin seller/user management with notifications on every decision
- Stripe Checkout orders (server-side callbacks, idempotent paid/sold transitions, refunds) — test keys locally, live keys only in production
- Reviews (delivered orders only), wishlist, and notifications
- Aggregation-only analytics for admin/seller/buyer dashboards, including buyer monthly spending
- Bechedaw Assistant endpoint (`POST /api/ai/chat`) with DB listing search + real Gemini replies (mock never in production)
- Idempotent seeds: starter categories (`npm run seed:categories`) and demo data (`npm run seed:demo`)

## npm packages

Explicit dependency list (mirrors `package.json` — install with
`npm install`):

| Package | Purpose |
| --- | --- |
| `express` | HTTP API framework (routes, central error handler) |
| `mongodb` | Official native MongoDB driver (no Mongoose) — models, aggregation pipelines |
| `cors` | CORS for the allowed client origins (`CLIENT_URL`) |
| `dotenv` | Loads `server/.env` |
| `jose` | Verifies Better Auth JWTs against the client's JWKS endpoint |
| `stripe` | Stripe Checkout sessions, session retrieval, refunds (BDT) |
| `nodemon` (dev) | Restarts the server on file changes (`npm run dev`) |

## Test logins (placeholders only)

Accounts live in the **client** app's Better Auth (`users` collection,
shared MongoDB). These rows are **placeholders showing the expected
accounts to create locally** — no credentials are stored in this
repository. Register each account via the client's `/register` page
with a password that follows the policy (≥ 6 characters, one uppercase
+ one lowercase), then keep the real local values in your own notes —
never commit real passwords or `.env` values.

| Role | Email (placeholder) | Password (placeholder) | Dashboard |
| --- | --- | --- | --- |
| Admin | `admin@example.com` | `<ADMIN_PASSWORD>` | `/dashboard/admin` (promote your local user: set `users.role` to `admin` in MongoDB) |
| Seller | `seller@example.com` | `<SELLER_PASSWORD>` | `/dashboard/seller` (register choosing **Sell** → pending; an admin approves) |
| User (buyer) | `user@example.com` | `<USER_PASSWORD>` | `/dashboard/user` (register choosing **Buy**) |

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
| `STRIPE_SECRET_KEY` | Test-mode key (`sk_test_…`) locally | Live key only in the production deployment env — never commit a real value |
| `SERVER_URL` | `http://localhost:5000` | `https://<your-server-domain>.vercel.app` (Stripe callback base URL) |
| `STRIPE_MOCK` (optional) | Unset (set `true` only for local fake-session tests) | Never set |
| `GEMINI_API_KEY` | Your Gemini API key (assistant disabled without it) | Same key, production env only |
| `GEMINI_MODEL` (optional) | Unset (defaults to `gemini-3.5-flash-lite`) | Same, or your chosen available model |
| `GEMINI_MOCK` (optional) | Unset (set `true` only for local fake-reply tests) | Never set — the server refuses mock replies in production |
| `DEMO_PASSWORD` | Shared password for `npm run seed:demo` accounts (policy: ≥6 chars, upper + lower) | Not used in production |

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
- Orders & Stripe Checkout payments — see below
- Reviews and wishlist — see below
- Dashboard analytics (`GET /api/analytics/admin|seller|buyer`) — see below
- Bechedaw Assistant: `POST /api/ai/chat` (logged-in, rate-limited; DB listing search + Gemini)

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
`condition` (`new` | `like-new` | `used` | `refurbished`), `location`, `images`
(array of http(s) URLs, max 10; a single `image` URL is also accepted
on input), `sellerId`, `status` (`pending` | `approved` | `rejected` |
`sold`), `isFeatured`, `sold`, `views`, timestamps. All input is validated (400 on
invalid values); `sellerId`, `status`, `isFeatured` and `views` in a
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

To become an approved seller, use the admin dashboard (seller
applications / sellers pages) or set `sellerStatus: "approved"` on the
user document in MongoDB. To make an admin, set `role: "admin"` on the
user document in the `users` collection in MongoDB (there is no
self-service sign-up for admins).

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

## Orders &amp; Stripe Checkout (BDT)

Orders (`orders` collection) snapshot the listing title/image, buyer,
seller, amount and shipping address at purchase time; every order has
a matching `payments` document with a unique `transactionId`
(`txn_…`), Stripe session/payment-intent ids, and its own status.

| Endpoint | Access | Description |
| --- | --- | --- |
| `POST /api/orders/checkout` (alias `POST /api/orders`) | logged-in | Create pending order + payment (amount read from the listing in DB; body amount ignored) and a Stripe Checkout session; returns `{ order, payment, url, sessionId, transactionId }`. Blocks own listings (403), unapproved (403), sold (409) and duplicate pending checkouts (409) |
| `GET /api/orders/checkout/success?session_id=…&orderId=…` | browser (Stripe redirect) | Retrieves the session from Stripe, verifies `payment_status=paid`, amount and currency, then marks payment `paid`, order `confirmed`, listing `sold`, and notifies the buyer. **Idempotent** — repeating it changes nothing and sends no second notification |
| `GET /api/orders/checkout/cancel?session_id=…&orderId=…` | browser (Stripe redirect) | Cancels the pending order/payment and redirects back with `?payment=cancelled`. Expired/unpaid sessions redirect with `?payment=failed` |
| `GET /api/orders/me` | buyer | My orders (optional `status` filter, paginated) |
| `GET /api/orders/sales` | seller | Sales of my listings (optional `status` filter) |
| `GET /api/orders/:id` | buyer / seller / admin | Order + payment receipt data |
| `PATCH /api/orders/:id/ship` | seller (owner) | `confirmed → shipped` |
| `PATCH /api/orders/:id/deliver` | buyer (owner) | `shipped → delivered` |
| `PATCH /api/orders/:id/cancel` | buyer (owner) | Cancel a still-pending order |
| `GET /api/admin/orders` | admin | All orders (`search` title/transaction, `status`, `buyerId`, `sellerId` filters) |
| `PATCH /api/admin/orders/:id/refund` | admin | Refund a paid order via Stripe; order/payment become `refunded` and the listing is unsold again (second refund → 409) |
| `GET /api/admin/transactions` | admin | All payments (`search` transaction/session/payment-intent, `status` filter) |

Creating an order notifies the seller (`order_created`); a successful
payment notifies the buyer (`payment_successful`); refunds notify both
parties. Ownership is checked on every order action.

Configuration: set `STRIPE_SECRET_KEY` to a **test-mode** key
(`sk_test_…`) for local development (live keys only in the production
deployment env) and `SERVER_URL` to this API's public base URL (used for
the Stripe success/cancel callback URLs), in `server/.env` / Vercel
env vars — see `.env.example`. Without a key, checkout creation
returns 503 before writing anything. For local automated tests only,
`STRIPE_MOCK=true` (non-production) enables fake in-memory checkout
sessions instead of real Stripe calls.

## Reviews

Reviews (`reviews` collection) are written only by the buyer of a
**delivered** order, **once per order** (unique index on `orderId`):
`{ listingId, orderId, buyerId, buyerName, sellerId, rating (1–5 integer),
comment, timestamps }`.

| Endpoint | Access | Description |
| --- | --- | --- |
| `POST /api/reviews` | buyer of the order | Create (`{orderId, rating, comment}`); 403 non-buyer, 409 if not delivered or already reviewed |
| `GET /api/reviews?listingId=` / `?sellerId=` | public | Reviews for a listing/seller (latest first, paginated) |
| `GET /api/reviews` | public | Latest reviews overall (home testimonials) |
| `GET /api/reviews/seller/:sellerId` | public | `{averageRating, count, reviews}` for a seller |
| `GET /api/reviews/me` | logged-in | My reviews |
| `DELETE /api/reviews/:id` | admin | Remove a review (seller averages update automatically) |

Listing details (`GET /api/listings/:id`) also include
`sellerRating: {averageRating, count}` aggregated over the seller's reviews.

## Wishlist

The wishlist is the `wishlist` array (listing id strings) on the
`users` document. `GET /api/wishlist/me` returns
`{count, listingIds, listings}` (existing listings in saved order);
`POST /api/wishlist` saves (idempotent; approved, unsold listings
only), `POST /api/wishlist/toggle` toggles, and
`DELETE /api/wishlist/:listingId` removes (idempotent).

## Admin users &amp; sellers

| Endpoint | Access | Description |
| --- | --- | --- |
| `GET /api/admin/users` | admin | List users (`search` name/email, `role`, `sellerStatus`, paginated) |
| `GET /api/admin/users/:userId` | admin | User details + activity stats + recent buyer/seller orders |
| `PATCH /api/admin/users/:userId/ban` | admin | Ban (optional `reason`; banned users are blocked by the auth middleware). Banning yourself → 409 |
| `PATCH /api/admin/users/:userId/unban` | admin | Lift a ban |
| `PATCH /api/admin/sellers/:userId/suspend` | admin | Suspend a seller (optional `reason`); suspended sellers are blocked from creating/editing listings |
| `PATCH /api/admin/sellers/:userId/unsuspend` | admin | Reinstate a suspended seller |
| `GET /api/admin/sellers/:userId/listings` | admin | A seller's listings (optional `status` filter) |
| `GET /api/admin/sellers/:userId/sales` | admin | A seller's orders (optional `status` filter) |

Promote/approve/reject seller endpoints are documented under
"Seller applications &amp; seller management" above. Ban/suspend
decisions create notifications for the affected user.

## Dashboard analytics

`src/routes/analytics.routes.js` computes every dashboard statistic
with MongoDB aggregation pipelines (`$match`, `$group`, `$project`,
`$lookup`, `$sort`) — the client only displays the results. Revenue
counts **paid, not-refunded orders only** (statuses `confirmed`,
`shipped`, `delivered`), grouped by `paidAt` month. Trend series cover
the last 6 months and are zero-filled server-side.

| Endpoint | Access | Returns |
| --- | --- | --- |
| `GET /api/analytics/admin` | admin | `{users:{total,sellersPending,sellersApproved}, listings:{active,pending,sold,total}, orders:{total}, revenue:{total}, categoriesTotal, monthlyRevenue[], listingTrend[], orderTrend[], popularCategories[] (top 6 by listing count), pendingSellerApplications, approvalTrend[]}` |
| `GET /api/analytics/seller` | seller (scoped to token user) | `{listings:{active,pending,sold,total}, ordersReceived, revenue:{total}, pendingShipments, monthlyRevenue[], recentOrders[]}` |
| `GET /api/analytics/buyer` | logged-in (scoped to token user) | `{totalOrders, amountSpent, monthlySpending[] (paid orders grouped by `paidAt` month, last 6 months, zero-filled — drives the buyer dashboard spending chart), wishlistCount, recentOrders[], recentReviews[]}` |

## Seed the 6 starter categories

With `MONGODB_URI` set in `server/.env` (see `.env.example`), from the
**`server/` directory**:

```bash
npm run seed:categories
# equivalent: npm run seed
# or directly: node src/seed/seedCategories.js
```

This upserts Electronics, Furniture, Vehicles, Books, Fashion and
Home Appliances by slug, so running it again is safe (it updates
missing fields instead of duplicating). It prints each category with
its approved-listing count when done. To run before any user exists is
fine — categories don't depend on users.

### Demo seed (`npm run seed:demo`)

```bash
# Requires: client dev server running (Better Auth sign-ups happen
# there) and DEMO_PASSWORD set in server/.env.
npm run seed:demo
```

Idempotent demo dataset: 3 approved demo sellers + 2 demo buyers
(created through Better Auth, log in with `DEMO_PASSWORD`), 36
available approved listings (6 per category, 8 featured, Unsplash
images verified at seed time), plus 12 sold listings with delivered
paid orders and reviews across the last 6 months. It never deletes
or overwrites existing data — re-running only fills what is missing.
Demo emails are `demo.seller1@example.com`, `demo.seller2@example.com`,
`demo.seller3@example.com`, `demo.buyer1@example.com` and
`demo.buyer2@example.com`.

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
claims from the token. Seller approvals and user bans are managed in
the client admin dashboard; setting `sellerStatus` / `isBanned`,
`banReason`, `banExpires` directly on the user document in MongoDB is
the equivalent fallback.

Unknown routes and errors go through the central handler in
`src/middleware/errorHandler.js`, which returns JSON such as
`{ "success": false, "message": "Not Found - /nope" }`.

## Deploy on Vercel

1. Push this folder as its own GitHub repository.
2. In Vercel: **Add New → Project**, import that repository.
3. Framework preset: **Other**, Root Directory: `./`. Leave the build
   command/output settings at their defaults — `vercel.json` rewrites all
   traffic to `api/index.js`.
4. Add `MONGODB_URI`, `CLIENT_URL`, `BETTER_AUTH_URL`,
   `NODE_ENV=production`, `STRIPE_SECRET_KEY` (live key), `SERVER_URL`
   and `GEMINI_API_KEY` under **Settings → Environment Variables**
   (see the full list in **Environment** above), then deploy.
5. Deploy the client, then set this project's `CLIENT_URL` **and**
   `BETTER_AUTH_URL` to the client domain, set the client's
   `BETTER_AUTH_URL` to its own domain too, and redeploy both projects
   so browser calls are allowed by CORS and JWT issuer/JWKS match.
6. Verify `https://<your-server-domain>/health` shows
   `"database": "connected"`.
