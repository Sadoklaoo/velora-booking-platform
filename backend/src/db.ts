import { Pool } from 'pg';

/** Minimal structural type so tests can inject an in-memory Postgres (pg-mem)
 *  while production uses a real `pg` Pool against PostgreSQL in Docker. */
export interface DbClient {
  query(text: string, params?: unknown[]): Promise<{ rows: any[]; rowCount: number | null }>;
  release(): void;
}
export interface DbPool {
  query(text: string, params?: unknown[]): Promise<{ rows: any[]; rowCount: number | null }>;
  connect(): Promise<DbClient>;
  end(): Promise<void>;
}

export function createPool(connectionString = process.env.DATABASE_URL): DbPool {
  if (!connectionString) throw new Error('DATABASE_URL is not set (see .env.example)');
  // Neon (production): use the POOLED connection string — it carries
  // sslmode=require, which node-postgres honours from the string itself,
  // so no explicit ssl config is needed here. Small pool: the API is a
  // single free-tier instance and Neon free compute is modest; idle
  // clients close quickly so Neon can scale to zero when traffic stops.
  const max = Math.min(50, Math.max(1, Number(process.env.PG_POOL_MAX) || 10));
  return new Pool({
    connectionString, max, idleTimeoutMillis: 10_000,
    connectionTimeoutMillis: 15_000,
  }) as unknown as DbPool;
}

export const SCHEMA_SQL = `
-- gen_random_uuid() is built into PostgreSQL 13+, no extension needed.
CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('user','admin')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS venues (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  city TEXT NOT NULL,
  address TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  venue_id UUID NOT NULL REFERENCES venues(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  starts_at TIMESTAMPTZ NOT NULL,
  price_cents INTEGER NOT NULL DEFAULT 0 CHECK (price_cents >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS slots (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id UUID NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  starts_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS seats (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  slot_id UUID NOT NULL REFERENCES slots(id) ON DELETE CASCADE,
  label TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'available' CHECK (status IN ('available','booked')),
  UNIQUE (slot_id, label)
);
CREATE TABLE IF NOT EXISTS reservations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  seat_id UUID NOT NULL REFERENCES seats(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'confirmed'
    CHECK (status IN ('confirmed','cancelled','pending_payment')),
  payment_status TEXT NOT NULL DEFAULT 'simulated_paid',
  amount_cents INTEGER,
  currency TEXT,
  stripe_checkout_session_id TEXT,
  stripe_payment_intent_id TEXT,
  -- Seat-hold deadline for pending_payment reservations (simulated TTL or
  -- Stripe Checkout Session expiry). NULL once confirmed / for free events
  -- and for pre-hold legacy rows.
  expires_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- Idempotent migrations for databases created before Stripe checkout existed
-- (e.g. an existing Docker volume): safe to run on every startup.
ALTER TABLE reservations ADD COLUMN IF NOT EXISTS amount_cents INTEGER;
ALTER TABLE reservations ADD COLUMN IF NOT EXISTS currency TEXT;
ALTER TABLE reservations ADD COLUMN IF NOT EXISTS stripe_checkout_session_id TEXT;
ALTER TABLE reservations ADD COLUMN IF NOT EXISTS stripe_payment_intent_id TEXT;
ALTER TABLE reservations ADD COLUMN IF NOT EXISTS expires_at TIMESTAMPTZ;
-- Sweeper/lazy-expiry lookups only ever scan live holds by deadline.
CREATE INDEX IF NOT EXISTS reservations_pending_expiry_idx
  ON reservations (expires_at) WHERE status = 'pending_payment';
-- Rotating refresh tokens: only the SHA-256 hash is stored. family_id groups
-- every rotation of one login session so reuse can revoke the whole family.
CREATE TABLE IF NOT EXISTS refresh_tokens (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  family_id UUID NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  replaced_by_id UUID REFERENCES refresh_tokens(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS refresh_tokens_family_idx ON refresh_tokens (family_id);
CREATE INDEX IF NOT EXISTS refresh_tokens_user_idx ON refresh_tokens (user_id);
`;

export async function migrate(db: DbPool): Promise<void> {
  // Run statements one by one (works on real PostgreSQL and pg-mem in tests).
  for (const stmt of SCHEMA_SQL.split(/;\s*\n/).map((s) => s.trim()).filter(Boolean)) {
    await db.query(stmt);
  }
  // Widen the status CHECK on pre-Stripe databases (their constraint only
  // allows confirmed/cancelled and would reject 'pending_payment' holds).
  // PostgreSQL names the inline constraint reservations_status_check; drop
  // and re-add it with the full status list. On a fresh DB this is a no-op
  // equivalent. (pg-mem names inline constraints differently, but its schema
  // is always created fresh from SCHEMA_SQL above, which already includes
  // pending_payment — the extra named constraint is then simply additive.)
  await db.query('ALTER TABLE reservations DROP CONSTRAINT IF EXISTS reservations_status_check')
    .catch(() => undefined);
  await db.query(
    `ALTER TABLE reservations ADD CONSTRAINT reservations_status_check
     CHECK (status IN ('confirmed','cancelled','pending_payment'))`)
    .catch((e: any) => { if (e?.code !== '42710') throw e; }); // already exists
  // Belt-and-braces: at most one ACTIVE reservation per seat — confirmed OR
  // held pending payment — enforced by the DB, not just the seat-status flip.
  // (Replaces the old confirmed-only index; drop/recreate keeps it idempotent.)
  await db.query('DROP INDEX IF EXISTS one_confirmed_reservation_per_seat');
  await db.query('DROP INDEX IF EXISTS one_active_reservation_per_seat');
  await db.query(
    `CREATE UNIQUE INDEX one_active_reservation_per_seat
     ON reservations (seat_id) WHERE status IN ('confirmed','pending_payment')`);
}

