# Velora — Real-time Booking Platform

A full-stack event booking platform with **live seat availability** and
**concurrency-safe reservations** — when two people click the same seat at the
same moment, exactly one booking succeeds and the other gets a clean `409`.

Built as a portfolio project: Node.js/TypeScript API, Angular web app
(dark premium UI — Fraunces + Inter, champagne-gold accent, live seat map
with multi-seat selection and order summary), Flutter mobile client
skeleton, PostgreSQL, Socket.io, Docker, CI.

## Architecture

```mermaid
flowchart LR
    subgraph Clients
        WEB[Angular 19 web app<br/>standalone components + signals]
        FLU[Flutter app<br/>browse + login skeleton]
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
`UNIQUE (seat_id) WHERE status = 'confirmed'` on reservations.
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
| Mobile | Flutter (skeleton: events + login) |
| Payments | Simulated by default; Stripe Checkout (test mode) + signed webhooks |
| Docs | OpenAPI 3 + Swagger UI at `/api/docs` |
| Tests | Vitest + Supertest against in-memory PostgreSQL (pg-mem) |
| DevOps | Docker, Docker Compose, GitHub Actions CI |

## Features

- Register / login (short-lived JWT access tokens + **rotating, revocable refresh tokens** with reuse detection, hashed passwords), role-based admin
- Browse venues & events with **search, city filter, sorting and pagination**, event detail with time slots and live seat counts
- Interactive seat map with **real-time updates** over WebSockets
- Book / cancel seats; cancellation frees the seat and broadcasts it
- My bookings page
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
cd backend && npm test        # 32 tests: auth + refresh-token rotation/reuse,
                              # 10-way same-seat race, cancel/rebook,
                              # WebSocket broadcast, simulated payments,
                              # Stripe checkout + signed-webhook flow (offline),
                              # rate limiting, events search/pagination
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
| POST | `/api/reservations` | user | Book a seat (409 if taken) |
| GET | `/api/reservations/me` | user | My bookings |
| DELETE | `/api/reservations/:id` | user | Cancel, seat freed + broadcast |
| POST | `/api/payments/intent` | user | Simulated payment intent (simulated provider only) |
| POST | `/api/payments/stripe/webhook` | Stripe | Signed webhook: confirms/releases `pending_payment` holds |

WebSocket: emit `join-slot` with a slot id, listen for `seat:updated`.
Full spec: `GET /api/openapi.json` / Swagger UI at `/api/docs`.

## Screenshots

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
- Designed concurrency-safe seat reservations using atomic SQL updates inside transactions plus a partial unique index, guaranteeing no double-booking under parallel load — proven by an automated test racing 10 simultaneous bookings on one seat (1 succeeds, 9 rejected).
- Shipped with Docker Compose (API + PostgreSQL + Angular/Nginx), GitHub Actions CI (typecheck, tests, production builds), seed data, and a payment layer that is simulated by default with optional Stripe Checkout (test mode) confirmed via signature-verified, idempotent webhooks.

## Roadmap

- [x] Stripe test-mode checkout + webhook confirmation
- [ ] Seat holds with TTL for the simulated flow (Stripe holds already expire with the 30-minute Checkout Session)
- [ ] Flutter seat map with live updates; publish web demo
- [x] Refresh tokens, rate limiting, pagination/search for events
- [ ] Deploy: API + Postgres on a PaaS, Angular on static hosting

## Project layout

```
backend/    Express + TypeScript API, tests, seed, demo server
frontend/   Angular 19 app (standalone components, signals)
flutter/    Flutter client skeleton (events + login)
docs/       README screenshots of the running app
docker-compose.yml · .github/workflows/ci.yml · .env.example
```
