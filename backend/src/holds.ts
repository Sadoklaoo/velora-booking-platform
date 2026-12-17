/**
 * Seat holds with TTL.
 *
 * Booking a paid seat no longer confirms instantly:
 * - simulated provider: the seat is HELD as
 *   status='pending_payment', payment_status='simulated_pending' with
 *   expires_at = now + SEAT_HOLD_TTL_MINUTES (default 5). The owner confirms
 *   via POST /api/reservations/:id/confirm (-> confirmed / simulated_paid)
 *   or releases it via DELETE; an unconfirmed hold expires, is cancelled
 *   (payment_status='expired') and the seat goes back on sale.
 * - Stripe provider: the same pending_payment hold, with
 *   payment_status='requires_payment' and expires_at aligned to the
 *   30-minute Checkout Session expiry. Only the signed webhook confirms it;
 *   the confirm endpoint refuses Stripe holds.
 * - free events confirm immediately (no hold, expires_at NULL).
 *
 * Expiry is enforced lazily on reads/booking attempts (seat map, event
 * detail, my bookings, booking, confirm, cancel) AND by a background
 * sweeper started only from the server entrypoint (src/index.ts) — see
 * createApp's returned sweepExpiredHolds / startSeatHoldSweeper in app.ts.
 * Tests never start the timer; they call the sweep function directly.
 */

export interface SeatHoldConfig {
  /** Simulated-hold lifetime in minutes (env SEAT_HOLD_TTL_MINUTES, 1-60). */
  ttlMinutes: number;
  /** Same, in seconds — returned to clients as holdTtlSeconds. */
  ttlSeconds: number;
  /** Background sweep interval in seconds (env SEAT_HOLD_SWEEP_SECONDS). */
  sweepSeconds: number;
}

export type SeatHoldConfigOverrides = Partial<
  Pick<SeatHoldConfig, 'ttlMinutes' | 'sweepSeconds'>>;

export const SEAT_HOLD_TTL_DEFAULT_MINUTES = 5;
export const SEAT_HOLD_SWEEP_DEFAULT_SECONDS = 30;

function parseBoundedInt(
  name: string, raw: string | undefined, fallback: number, min: number, max: number,
): number {
  if (raw === undefined || raw.trim() === '') return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < min || value > max) {
    // Fail fast at startup: a silently clamped/ignored TTL would make holds
    // expire at a different time than the operator (and the UI countdown,
    // which is driven by expires_at) expects.
    throw new Error(
      `${name} must be an integer between ${min} and ${max}, got "${raw}". ` +
      `Fix it or unset it to use the default (${fallback}).`);
  }
  return value;
}

function checkOverride(name: string, value: number, min: number, max: number): number {
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new Error(`${name} override must be an integer between ${min} and ${max}, got ${value}`);
  }
  return value;
}

/** Resolve + validate seat-hold config (overrides win; tests inject here). */
export function resolveSeatHoldConfig(
  env: NodeJS.ProcessEnv = process.env,
  overrides: SeatHoldConfigOverrides = {},
): SeatHoldConfig {
  const ttlMinutes = overrides.ttlMinutes !== undefined
    ? checkOverride('SEAT_HOLD_TTL_MINUTES', overrides.ttlMinutes, 1, 60)
    : parseBoundedInt('SEAT_HOLD_TTL_MINUTES', env.SEAT_HOLD_TTL_MINUTES,
        SEAT_HOLD_TTL_DEFAULT_MINUTES, 1, 60);
  const sweepSeconds = overrides.sweepSeconds !== undefined
    ? checkOverride('SEAT_HOLD_SWEEP_SECONDS', overrides.sweepSeconds, 1, 3600)
    : parseBoundedInt('SEAT_HOLD_SWEEP_SECONDS', env.SEAT_HOLD_SWEEP_SECONDS,
        SEAT_HOLD_SWEEP_DEFAULT_SECONDS, 1, 3600);
  return { ttlMinutes, ttlSeconds: ttlMinutes * 60, sweepSeconds };
}
