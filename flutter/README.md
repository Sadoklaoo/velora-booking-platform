# Velora — Flutter client

Flutter client for the Real-time Booking Platform API, in the same dark
champagne-gold premium theme as the Angular web app: serif display type,
generated gradient artwork per event (no network images), staggered
entrance animations, skeleton loading, haptics and a curved glowing
stage over a pinch-zoomable seat map.

## Features

- **Events** — searchable catalogue (`GET /api/events?q=...`) with a
  featured-event hero, city filter chips, date/price badges on generated
  artwork cards, pull to refresh.
- **Event detail** — immersive artwork header (Hero transition from the
  catalogue), performance-time (slot) picker cards with availability
  bars and a sticky "Choose seats" CTA (`GET /api/events/:id`).
- **Live seat map** — seat-shaped seats grouped by row with a centre
  aisle, curved glowing stage, legend (available / selected / held /
  booked), pinch-zoom/pan, and a flash animation when a seat changes
  live. Socket.IO: emits `join-slot`,
  listens for `seat:updated` (`{id, slot_id, label, status}`), so seats
  change in real time as others book; if your selected seat is taken it is
  deselected with a message. Reconnects automatically, re-joins the room
  and refetches seats to catch up.
- **Booking** (`POST /api/reservations {seatId}`), all three outcomes:
  - *Simulated hold* — `pending_payment` with `expires_at`/`holdTtlSeconds`:
    countdown-ring bottom sheet (mm:ss) with **Confirm**
    (`POST /api/reservations/:id/confirm`) and **Release**
    (`DELETE /api/reservations/:id`); expiry releases the seat.
  - *Stripe* — `payment.checkoutUrl` is opened in the browser
    (url_launcher); the webhook confirms the hold after payment.
  - *Free event* — confirmed immediately.
  - Losing the race for a seat (409) shows a message and refreshes the map.
- **Auth** — login/register; access + refresh tokens persisted with
  shared_preferences. On `401 token_expired` the client refreshes once
  (`POST /api/auth/refresh`, rotating pair) and retries; logout revokes
  server-side (`POST /api/auth/logout`) and clears the session.
- **My bookings** — ticket-stub cards with perforation, status/payment
  badges and a live hold countdown; confirm a simulated hold, cancel a
  booking or release a hold.
- **Login** — branded card with log-in/register toggle, password
  visibility and one-tap demo-account fill.

Code layout: `lib/main.dart` (app/theme bootstrap), `lib/api.dart`
(REST + session), `lib/models.dart`, `lib/theme.dart` (design system),
`lib/screens/` (events, event detail, seat map + hold sheet, login,
my bookings, shared premium components in `common.dart`).

## Run

The backend must be running first (from the repo root, e.g.
`docker compose up` — API on http://localhost:3000).

This folder ships only `lib/` + `pubspec.yaml`; generate the platform
folders once, then run:

```bash
cd flutter
flutter create --platforms=android,ios,web,windows .
                        # generates platform folders; if asked about
                        # overwriting existing files, decline (keep lib/)
flutter pub get
flutter analyze
flutter run             # desktop/web: API at http://localhost:3000
```

### Pointing at the API (`API_BASE`)

The API base (REST **and** Socket.IO) defaults to `http://localhost:3000`
and is overridable at run/build time:

```bash
# Android emulator (10.0.2.2 = your PC's localhost from inside the emulator)
flutter run --dart-define=API_BASE=http://10.0.2.2:3000

# Physical device on the same Wi-Fi: use your PC's LAN IP
flutter run --dart-define=API_BASE=http://192.168.1.42:3000

# Deployed/demo API
flutter run --dart-define=API_BASE=https://your-api.example.com
```

Notes:

- **Android cleartext HTTP:** Android blocks plain `http://` by default.
  For local development either run on desktop/web, use an HTTPS API, or
  allow cleartext in the generated `android/app/src/main/AndroidManifest.xml`
  (`<application android:usesCleartextTraffic="true" ...>` — dev only,
  do not ship that). The Socket.IO websocket (`ws://`) is subject to the
  same rule.
- **Physical device:** phone and PC must be on the same network, the API
  must listen on all interfaces (Docker Compose does), and your PC
  firewall must allow port 3000.
- **Demo login:** `demo@example.com` / `Demo123!` (seeded demo user) — email is
  prefilled on the login screen; or create an account in-app.
- To see live updates: open the same slot's seat map in the web app (or a
  second device) and book a seat — the map updates instantly.

## Dependencies

`http`, `socket_io_client` ^3.1.2 (v3 client ↔ Socket.IO server v4.7+,
backend uses ^4.7.5), `shared_preferences`, `url_launcher`.
Requires Dart ≥3.5 / Flutter ≥3.24 (developed against Flutter 3.41 /
Dart 3.11).
