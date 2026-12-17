/** Shared formatting helpers for the Velora pages. */

export const errMsg = (e: any): string => {
  if (e?.status === 429) {
    return 'Too many attempts — please wait a moment and try again.';
  }
  // Backend error codes that should not be shown raw to users.
  const code = e?.error?.error;
  if (code === 'token_expired') return 'Your session expired — please log in again.';
  return e?.error?.message || code || e?.message || 'Something went wrong';
};

export const formatPrice = (cents: number): string =>
  cents ? `€${(cents / 100).toFixed(2)}` : 'Free';

/** Whole seconds until an ISO deadline (negative once passed). */
export const secondsUntil = (iso: string, nowMs: number): number =>
  Math.ceil((new Date(iso).getTime() - nowMs) / 1000);

/** Seat-hold countdown as mm:ss (e.g. "04:37"); "00:00" once expired. */
export const formatCountdown = (iso: string, nowMs: number): string => {
  const total = Math.max(0, secondsUntil(iso, nowMs));
  const mm = String(Math.floor(total / 60)).padStart(2, '0');
  const ss = String(total % 60).padStart(2, '0');
  return `${mm}:${ss}`;
};

export const dayOfMonth = (iso: string): string =>
  String(new Date(iso).getDate()).padStart(2, '0');

export const monthShort = (iso: string): string =>
  new Date(iso).toLocaleDateString('en-GB', { month: 'short' });

export const weekdayShort = (iso: string): string =>
  new Date(iso).toLocaleDateString('en-GB', { weekday: 'short' });

export const timeShort = (iso: string): string =>
  new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
