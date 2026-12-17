# Deploy Velora free: Vercel + Render + Neon

Frontend on Vercel, API on Render (free Docker web service), Postgres on
Neon (free). Total cost: €0. One-time setup, ~10 minutes.

> ⚠️ **Never paste the Neon connection string into chat, GitHub, or any
> file in this repo.** It contains the database password. It goes in
> exactly one place: Render's dashboard when prompted.

## 0. Push first

Render reads `render.yaml` from GitHub, so the latest code must be pushed
to `main` before step 2.

## 1. Neon — free Postgres (~2 min)

1. Go to **neon.tech** → **Sign up with GitHub**.
2. **Create project**: name `velora`, Postgres version default,
   region **AWS EU (Frankfurt)** — same region as the Render API.
3. On the project dashboard, open **Connect** and copy the
   **pooled** connection string (the host contains `-pooler`, and the
   string ends with `?sslmode=require`). Keep it in your clipboard /
   password manager only.

## 2. Render — free API (~5 min)

1. Go to **render.com** → **Get started** → sign up **with GitHub**
   and authorize access to the `velora-booking-platform` repo.
2. **New +** (top right) → **Blueprint**.
3. Select the **`velora-booking-platform`** repository → Render reads
   `render.yaml` and shows one service: **`velora-api`** (Docker, free,
   Frankfurt).
4. When prompted for **`DATABASE_URL`**, paste the Neon **pooled**
   connection string from step 1. Everything else (JWT secret, seed,
   CORS, simulated payments) is already set by the blueprint.
5. **Apply / Create** and wait for the first deploy (a few minutes).
   The service is live when the deploy shows **Live** and
   `https://velora-api-soqr.onrender.com/health` returns `{"status":"ok",…}`.
   First boot seeds the demo accounts automatically
   (`demo@example.com` / `Demo123!`, `admin@example.com` / `Admin123!`).
6. Copy the service URL from the top of the Render service page
   (actual deployed URL: `https://velora-api-soqr.onrender.com` —
   Render added the `-soqr` suffix).

## 3. Frontend — point Vercel at the real API ✅ done 2026-12-17

1. `frontend/src/environments/environment.prod.ts` `apiBase` =
   `https://velora-api-soqr.onrender.com`.
2. Repo-root `vercel.json` builds production (`build:prod`, real API;
   output `frontend/dist/booking-platform-web/browser`) and the Vercel
   project `velora-demo` was redeployed, so
   https://velora-demo-iota.vercel.app talks to the real Render API +
   Neon database, Socket.io included.
3. Verified end-to-end: health, events, demo login, seat map, CORS and
   Socket.io handshake.

Redeploying the frontend later: `vercel --prod` from the repo root, or
connect the repo to the Vercel project for git-based deploys.

## Free-tier notes (expected behaviour, not bugs)

- **Render free sleeps** after 15 minutes without traffic; the next
  request wakes it in ~1 minute. The frontend shows a
  "Waking up the server…" banner meanwhile. 750 free hours/month is
  plenty for a portfolio link.
- **Neon free scales to zero** after ~5 idle minutes and wakes on the
  next query in well under a second. 1 GB storage, no expiry, no card.
- **Don't use Render's free Postgres** — it expires 30 days after
  creation. That's why the database lives on Neon.
- Payments stay **simulated** in production (`PAYMENT_PROVIDER=simulated`):
  holds + confirm work end-to-end, no real money, no Stripe keys needed.
- Every push to `main` auto-deploys the API (`autoDeployTrigger: commit`).
  Seeding is idempotent, so restarts/redeploys never duplicate data.
