# Velora — Real-time Booking Platform

A full-stack event booking platform with **live seat availability** and
**concurrency-safe reservations** — when two people click the same seat at the
same moment, exactly one booking succeeds and the other gets a clean `409`.

Built as a portfolio project: Node.js/TypeScript API, Angular web app
(dark premium UI — Fraunces + Inter, champagne-gold accent, live seat map
with multi-seat selection and order summary), Flutter mobile client
(events, live seat map, hold countdown, ticket-stub bookings),
PostgreSQL, Socket.io, Docker, CI.

> 🌐 **Live website: https://velora-demo-iota.vercel.app** · 📖 **API docs:
> https://velora-api-soqr.onrender.com/api/docs** · 🔑 Demo login:
> `demo@example.com` / `Demo123!`

The live site is the Angular app talking to the real API on Render
(https://velora-api-soqr.onrender.com) backed by Neon Postgres, Socket.io
seat updates included. Payments are simulated. Note: the free API sleeps
after 15 idle minutes, so the first load can take ~1 minute to wake
(the UI shows a "Waking up the server…" banner).

## Architecture

```mermaid
flowchart LR
    subgraph Clients
        WEB[Angular 19 web app<br/>standalone components + signals]
        FLU[Flutter app<br/>events · live seat map · holds]
    end
    subgraph Server
        API[Node.js + TypeScript<br/>Express REST API]
        WS[Socket.io<br/>per-slot rooms]
    end
    DB[(PostgreSQL 16<br/>users · venues · events<br/>slots · seats · reservations)]
    PAY[Payment provider<br/>simulated default / Stripe Checkout test mode]

    WEB -- "REST + JWT" --> API
    FLU -- "REST + JWT" --> API
    WEB -- "join-slot / seat:updated" --> WS
    API --- WS
    API -- "SQL transactions" --> DB
    API --> PAY
```

**Why Express (not Fastify)?** Mainstream, minimal, and the ecosystem default
for Node/TypeScript APIs — the interesting engineering here is the booking
transaction and real-time layer, not framework throughput. The codebase keeps
routes, auth, payments and DB access in separate modules so swapping the HTTP
layer would be a contained change.

### The headline feature: no double-booking, ever

Booking a seat is a single atomic claim inside a transaction:

```sql
BEGIN;
UPDATE seats SET status = 'booked'
 WHERE id = $1 AND status = 'available'   -- only one racer can flip this row
RETURNING *;
-- 0 rows  -> ROLLBACK, respond 409 Seat already booked
INSERT INTO reservations (user_id, seat_id, payment_status) VALUES (...);
COMMIT;
```

Plus a partial unique index as a second line of defence:
`UNIQUE (seat_id) WHERE status IN ('confirmed','pending_payment')` on reservations
(confirmed bookings and unpaid holds alike).
A test fires **10 parallel bookings at the same seat** and asserts
exactly one `201` and nine `409`s (see `backend/tests/api.test.ts`).
On success the server broadcasts `seat:updated` to everyone viewing that
slot's seat map, so other screens grey the seat out instantly.

## Tech stack

| Layer | Tech |
|---|---|
| API | Node.js, TypeScript, Express, Zod validation, JWT + bcrypt |
| Real-time | Socket.io (rooms per time slot) |
| Database | PostgreSQL 16, hand-written SQL, transactions |
| Web | Angular 19, standalone components, signals, HttpClient |
| Mobile | Flutter (events, live seat map, hold countdown, bookings) |
| Payments | Simulated by default; Stripe Checkout (test mode) + signed webhooks |
| Docs | OpenAPI 3 + Swagger UI at `/api/docs` |
| Tests | Vitest + Supertest against in-memory PostgreSQL (pg-mem) |
| DevOps | Docker, Docker Compose, GitHub Actions CI |

## Features

- Register / login (short-lived JWT access tokens + **rotating, revocable refresh tokens** with reuse detection, hashed passwords), role-based admin
- Browse venues & events with **search, city filter, sorting and pagination**, event detail with time slots and live seat counts
- Interactive seat map with **real-time updates** over WebSockets
- Book / cancel seats; cancellation frees the seat and broadcasts it
- **Seat holds with TTL**: paid seats are held (`pending_payment`) before
  confirmation — simulated holds get a countdown + confirm/release step,
  Stripe holds expire with the Checkout Session (see below)
- My bookings page (held bookings show the countdown and confirm/release)
- Admin: create venue + event + slot with generated seat map (rows × seats)
- Simulated checkout by default (no keys); optional **Stripe Checkout in test mode** — seat held as `pending_payment`, signed webhook confirms or releases it
- **Rate limiting** (strict on auth routes; health + Stripe webhook exempt), health endpoint, central error handling, input validation everywhere

## Run it

### Option A — Docker Compose (recommended, real PostgreSQL)

```bash
docker compose up --build
# Web:  http://localhost:4200
# API:  http://localhost:3000   Docs: http://localhost:3000/api/docs
```

Demo data is seeded automatically (`SEED_ON_START=true`).

### Option B — Local dev, no Docker

```bash
# Terminal 1 — API on in-memory PostgreSQL (data resets on restart)
cd backend && npm install && npm run demo        # http://localhost:3000

# Terminal 2 — Angular dev server
cd frontend && npm install && npm start          # http://localhost:4200
```

For local dev against a real PostgreSQL instead: copy `.env.example` to
`backend/.env`, set `DATABASE_URL`, then `npm run seed && npm run dev`.

### Demo credentials (seed data, fictional)

| Role | Email | Password |
|---|---|---|
| Admin | `admin@example.com` | `Admin123!` |
| User | `demo@example.com` | `Demo123!` |

## Mock demo build (simulated data, optional)

A no-backend build of the Angular app also exists (`build:demo`). It is clearly
labelled "Demo mode" in the UI: **all data is simulated, there are no real
bookings or payments, and state resets on page reload.**

How it works: a build-time flag (`src/environments/environment.ts`,
`demo: false` normally) is swapped for `environment.demo.ts` (`demo: true`)
by the `demo` configuration in `frontend/angular.json`. In demo mode an HTTP
interceptor (`frontend/src/app/demo/`) routes the app's API calls to an
in-browser mock store that mirrors the real API contract — auth with rotating
refresh tokens, event search/filter/sort/pagination, seat maps, the 5-minute
seat-hold countdown with confirm/release/expiry (`410 hold_expired`), free
events confirming immediately, my bookings, and the admin create-event flow.
Simulated "other visitors" book and release seats in the slot you're viewing,
feeding the same handler the real Socket.io `seat:updated` event feeds, so
the seat map updates live. The real build is unchanged: no interceptor is
registered and it talks to the API on `localhost:3000` as before (the mock
store is a lazy chunk that is never loaded).

Try it: log in with `demo@example.com` / `Demo123!` (admin:
`admin@example.com` / `Admin123!`), or any email & password. Book a paid
seat to see the hold countdown, or the free open-mic event to confirm
instantly.

Build & redeploy:

```bash
cd frontend && npm run build:demo   # -> dist/booking-platform-web-demo/browser
```

The repo-root `vercel.json` builds the production app (`npm install` +
`npm run build:prod` in `frontend/`, SPA rewrites to `index.html`), so
connecting this repo to the Vercel project — or running `vercel --prod` from
the repo root — redeploys the live frontend against the real API.

## Deployment (free tier: Vercel + Render + Neon)

The full stack runs free, no card required:

| Piece | Host | Notes |
|---|---|---|
| Angular frontend | **Vercel** | https://velora-demo-iota.vercel.app — production build (`npm run build:prod`) talks to the real API; the labelled mock demo build (`build:demo`) remains available |
| Node/TypeScript API + Socket.io | **Render** free Docker web service (`render.yaml` Blueprint, Frankfurt) | https://velora-api-soqr.onrender.com — `/health`, `/api/docs` (deployed 2026-12-17) |
| PostgreSQL | **Neon** free (pooled connection, `sslmode=require`) | 1 GB, no expiry; deliberately not Render's free Postgres, which expires after 30 days |

Step-by-step setup (Neon project → Render Blueprint → paste the pooled
`DATABASE_URL` in Render's dashboard only): see **[DEPLOY.md](DEPLOY.md)**.

Cold starts are the free-tier trade-off: Render sleeps after 15 idle
minutes (~1 minute to wake; the UI shows a "Waking up the server…"
banner) and Neon scales to zero after ~5 idle minutes (wakes on the
next query). Production payments are simulated, CORS is locked to the
Vercel origin (`CORS_ORIGIN`), the JWT secret is generated by Render,
and demo data seeds idempotently on first boot
(`demo@example.com` / `Demo123!`).

## Payments: Stripe test mode (optional)

Simulated payments are the default — everything above works with no keys.
To try real Stripe Checkout **in test mode** (no real money moves):

1. Create a free Stripe account and copy your **test** secret key
   (`sk_test_...`) from https://dashboard.stripe.com/test/apikeys
2. Install the [Stripe CLI](https://docs.stripe.com/stripe-cli) and forward
   webhooks to the API; it prints a webhook signing secret (`whsec_...`):

   ```bash
   stripe listen --forward-to localhost:3000/api/payments/stripe/webhook
   ```

3. Put the values in a local `.env` next to `docker-compose.yml`
   (gitignored — **never commit keys**), then start the stack:

   ```bash
   PAYMENT_PROVIDER=stripe
   STRIPE_SECRET_KEY=sk_test_...
   STRIPE_WEBHOOK_SECRET=whsec_...
   APP_BASE_URL=http://localhost:4200
   # STRIPE_CURRENCY=eur   # optional, this is the default
   ```

   ```bash
   docker compose up --build
   ```

4. Book a paid event: the seat is held as `pending_payment` (nobody else can
   take it) and you are redirected to Stripe Checkout. Pay with the test
   card **4242 4242 4242 4242**, any future expiry, any CVC.
5. Stripe calls the webhook; only a signature-verified
   `checkout.session.completed` with `payment_status=paid` flips the
   reservation to `confirmed` / `paid`. If the session expires (30 minutes)
   or the payment fails, the hold is cancelled and the seat is freed and
   broadcast live. Duplicate webhook deliveries are idempotent.

Free events skip Stripe and confirm immediately. Live keys (`sk_live_...`)
are refused by the API on purpose — this integration is test-mode only.
Checkout is per seat: with several seats selected, you pay for the first,
then book the rest after returning.

## Seat holds with TTL

Booking a **paid** seat never confirms instantly — it creates a hold:

| Provider | Hold | Confirm via | Deadline (`expires_at`) |
|---|---|---|---|
| Simulated (default) | `pending_payment` / `simulated_pending` | `POST /api/reservations/:id/confirm` (owner) → `confirmed` / `simulated_paid` | now + `SEAT_HOLD_TTL_MINUTES` (default **5**, range 1–60; invalid values fail startup) |
| Stripe (test mode) | `pending_payment` / `requires_payment` | Signed webhook only — the confirm endpoint refuses Stripe holds with `409 stripe_payment_required` | Checkout Session expiry (30 minutes) |
| Free event | — (confirms immediately, `expires_at: null`) | — | — |

`POST /api/reservations` returns `{ reservation (incl. expires_at), seat,
payment, holdTtlSeconds }` (`holdTtlSeconds: null` for free events). While
held, the seat reads as `booked` for everyone else. The Angular app shows a
live **mm:ss countdown** with **Confirm payment (simulated)** and
**Release hold** actions on the seat-map page and in My bookings.

An unconfirmed hold **expires**: the reservation is cancelled
(`payment_status: expired`), the seat is freed and `seat:updated` is
broadcast. Expiry is enforced **lazily** (seat-map fetch, event detail,
booking attempt, my bookings, confirm, cancel) **and** by a background
sweeper every `SEAT_HOLD_SWEEP_SECONDS` (default 30, started only from the
server entrypoint — tests call the sweep function directly, no leaked
timers). Confirming after the deadline returns `410 hold_expired`;
confirming an already-confirmed booking is idempotent (`200`); releasing a
hold is `DELETE /api/reservations/:id` (same as cancelling). All
transitions are single `UPDATE ... WHERE status = 'pending_payment'`
statements, so confirm vs expiry vs cancel vs webhook is exactly-one-winner
— in particular a Stripe webhook arriving **after** a hold expired does not
resurrect the cancelled reservation (that payment would need a manual
refund).

Booking is **per seat**: selecting several seats creates one hold per seat,
each with its own countdown, confirmed/released separately (with Stripe you
pay for the first seat, then book the rest after returning).


## Auth, rate limiting & event search

- **Access tokens** are short-lived JWTs (default 15 min, `ACCESS_TOKEN_TTL`).
  Expired ones return `401 { error: "token_expired" }` so clients can refresh.
- **Refresh tokens** are opaque, stored only as SHA-256 hashes, and **rotate**
  on every `POST /api/auth/refresh`. Reusing an already-rotated token revokes
  the whole session family (theft detection). `POST /api/auth/logout` revokes
  the family and is idempotent. The Angular app refreshes once on
  `token_expired` (single-flight) and retries the original request.
  Lifetime: `REFRESH_TOKEN_TTL_DAYS` (default 7).
- **Rate limiting** (`express-rate-limit`, standard `RateLimit` headers, JSON
  429): general `/api` limit default 300/15 min/IP (`RATE_LIMIT_MAX`,
  `RATE_LIMIT_WINDOW_MS`), stricter auth limit default 20/15 min
  (`AUTH_RATE_LIMIT_MAX`). `/health` and the Stripe webhook are exempt.
  Behind one reverse-proxy hop set `TRUST_PROXY=1`; locally (API exposed
  directly) leave it unset. `RATE_LIMIT_ENABLED=false` disables it.
- **Events**: `GET /api/events?q=&city=&page=1&limit=12&sort=starts_at_asc`
  — case-insensitive search across title/description/venue, city filter,
  `starts_at_asc|starts_at_desc|price_asc|price_desc` sorting, and a
  `pagination { page, limit, total, totalPages, hasNext, hasPrev }` block
  alongside the original `events` array.

## Tests

```bash
cd backend && npm test        # 51 tests: auth + refresh-token rotation/reuse,
                              # 10-way same-seat race, cancel/rebook,
                              # WebSocket broadcast, simulated payments,
                              # seat holds (TTL confirm/expire/lazy+sweeper,
                              # Stripe-hold confirm refusal, late webhook),
                              # Stripe checkout + signed-webhook flow (offline),
                              # rate limiting, events search/pagination,
                              # CORS allowlist, idempotent seeding
cd frontend && npx ng build   # production build
```

Tests run the real schema and SQL against in-memory PostgreSQL (pg-mem),
so CI needs no Docker; production runs the identical code on PostgreSQL 16.

## API overview

| Method | Path | Auth | Description |
|---|---|---|---|
| GET | `/health` | – | Health check |
| POST | `/api/auth/register` · `/api/auth/login` | – | Access + refresh token pair |
| POST | `/api/auth/refresh` | – | Rotate refresh token (reuse revokes the session family) |
| POST | `/api/auth/logout` | – | Revoke refresh-token family (idempotent) |
| GET | `/api/auth/me` | user | Current user |
| GET / POST | `/api/venues` | – / admin | List / create venue |
| GET / POST | `/api/events` | – / admin | List (`?q=&city=&page=&limit=&sort=`, paginated) / create event |
| GET | `/api/events/:id` | – | Event + slots with seat counts |
| POST | `/api/events/:id/slots` | admin | Create slot + seat map |
| GET | `/api/slots/:id/seats` | – | Seat map |
| POST | `/api/reservations` | user | Book a seat: paid = TTL hold (`pending_payment` + `expires_at` + `holdTtlSeconds`), free = confirmed (409 if taken) |
| POST | `/api/reservations/:id/confirm` | user | Confirm a simulated hold (410 expired, 409 Stripe hold, idempotent) |
| GET | `/api/reservations/me` | user | My bookings (incl. hold `expires_at`) |
| DELETE | `/api/reservations/:id` | user | Cancel booking / release hold, seat freed + broadcast |
| POST | `/api/payments/intent` | user | Simulated payment intent (simulated provider only) |
| POST | `/api/payments/stripe/webhook` | Stripe | Signed webhook: confirms/releases `pending_payment` holds |

WebSocket: emit `join-slot` with a slot id, listen for `seat:updated`.
Full spec: `GET /api/openapi.json` / Swagger UI at `/api/docs`.

## Mobile app (Flutter)

The Flutter client shares the same API and Socket.io seat updates as the
web app — browse events, pick a performance, watch seats change live,
hold a seat with a countdown, and keep ticket-stub bookings.

<table>
  <tr>
    <td align="center" width="33%">
      <img src="docs/screenshots/mobile/events.png" alt="Velora mobile — events discovery" width="240"><br>
      <b>Events discovery</b><br>
      Featured hero, search and city filters, date badges and price pills.
    </td>
    <td align="center" width="33%">
      <img src="docs/screenshots/mobile/event-detail.png" alt="Velora mobile — event detail and performance times" width="240"><br>
      <b>Event detail &amp; times</b><br>
      Artwork header, venue details and performance slots with live availability.
    </td>
    <td align="center" width="33%">
      <img src="docs/screenshots/mobile/seat-map.png" alt="Velora mobile — live seat map" width="240"><br>
      <b>Live seat map</b><br>
      Glowing stage, seat states and a Live badge — seats update in real time via Socket.io.
    </td>
  </tr>
  <tr>
    <td align="center" width="33%">
      <img src="docs/screenshots/mobile/hold-countdown.png" alt="Velora mobile — seat hold countdown" width="240"><br>
      <b>Seat hold countdown</b><br>
      Booking holds the seat for 5 minutes; confirm before the ring runs out or it goes back on sale.
    </td>
    <td align="center" width="33%">
      <img src="docs/screenshots/mobile/my-bookings.png" alt="Velora mobile — my bookings ticket stubs" width="240"><br>
      <b>My bookings</b><br>
      Ticket-stub cards with status badges, pending-hold timers and cancel/release actions.
    </td>
    <td align="center" width="33%">
      <img src="docs/screenshots/mobile/login.png" alt="Velora mobile — log in" width="240"><br>
      <b>Log in</b><br>
      Branded auth card with one-tap demo account and rotating refresh tokens behind it.
    </td>
  </tr>
</table>

## Web app screenshots

**Events list** — hero, live availability bars, venue/date/price cards:

![Events list](docs/screenshots/events.png)

**Live seat map** — stage, legend, multi-seat selection and order summary;
booked seats update in real time for everyone viewing the slot via Socket.io:

![Live seat map](docs/screenshots/seat-map.png)

**Log in** — centred auth card with one-click demo accounts:

![Log in](docs/screenshots/login.png)

**API docs** — OpenAPI 3 spec served as Swagger UI at `/api/docs`:

![Swagger UI](docs/screenshots/swagger.png)

## CV bullet points

- Built a real-time event booking platform (Node.js/TypeScript, Angular, PostgreSQL, Socket.io) with live seat maps that update across clients via WebSocket rooms, JWT auth with role-based admin, rotating refresh tokens with reuse detection, rate limiting, searchable/paginated catalogue, and an OpenAPI-documented REST API.
- Designed concurrency-safe seat reservations using atomic SQL updates inside transactions plus a partial unique index, guaranteeing no double-booking under parallel load — proven by an automated test racing 10 simultaneous bookings on one seat (1 succeeds, 9 rejected); paid seats are held with a TTL (lazy + background expiry, exactly-one-winner confirm/expire transitions) before confirmation.
- Shipped with Docker Compose (API + PostgreSQL + Angular/Nginx), GitHub Actions CI (typecheck, tests, production builds), seed data, and a payment layer that is simulated by default with optional Stripe Checkout (test mode) confirmed via signature-verified, idempotent webhooks.

## Roadmap

- [x] Stripe test-mode checkout + webhook confirmation
- [x] Seat holds with TTL for the simulated flow (Stripe holds expire with the 30-minute Checkout Session)
- [x] Flutter seat map with live updates
- [x] Publish web demo — https://velora-demo-iota.vercel.app (now live against the real Render API + Neon Postgres)
- [x] Refresh tokens, rate limiting, pagination/search for events
- [x] Deploy: API on Render + Postgres on Neon (free tier), frontend on Vercel

## Project layout

```
backend/    Express + TypeScript API, tests, seed, demo server
frontend/   Angular 19 app (standalone components, signals)
flutter/    Flutter client (events, seat map, holds, bookings)
docs/       README screenshots of the running app
docker-compose.yml · .github/workflows/ci.yml · .env.example
```
