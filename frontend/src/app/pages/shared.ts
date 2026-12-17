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

export const dayOfMonth = (iso: string): string =>
  String(new Date(iso).getDate()).padStart(2, '0');

export const monthShort = (iso: string): string =>
  new Date(iso).toLocaleDateString('en-GB', { month: 'short' });

export const weekdayShort = (iso: string): string =>
  new Date(iso).toLocaleDateString('en-GB', { weekday: 'short' });

export const timeShort = (iso: string): string =>
  new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
