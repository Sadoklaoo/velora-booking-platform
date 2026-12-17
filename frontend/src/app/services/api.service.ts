import { HttpClient, HttpErrorResponse, HttpHeaders } from '@angular/common/http';
import { Injectable, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { io, type Socket } from 'socket.io-client';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../environments/environment';

/** API base from the build environment: localhost in dev/Docker, the
 *  Render API in the production build (environment.prod.ts). */
export const API_BASE = environment.apiBase;

export interface User { id: string; email: string; name: string; role: 'user' | 'admin' }
export interface EventItem {
  id: string; title: string; description: string; starts_at: string;
  price_cents: number; venue_name: string; venue_city: string;
}
export interface Pagination {
  page: number; limit: number; total: number; totalPages: number;
  hasNext: boolean; hasPrev: boolean;
}
export interface EventQuery {
  q?: string; city?: string; page?: number; limit?: number;
  sort?: 'starts_at_asc' | 'starts_at_desc' | 'price_asc' | 'price_desc';
}
export interface Slot { id: string; starts_at: string; seat_count: number; available_count: number }
export interface Seat { id: string; slot_id: string; label: string; status: 'available' | 'booked' }
export interface Reservation {
  id: string; status: string; seat_label: string; event_title: string;
  starts_at: string; venue_name: string; payment_status: string;
  amount_cents?: number | null; currency?: string | null;
  seat_id?: string;
  /**
   * Seat-hold deadline (ISO) while status is 'pending_payment': simulated
   * holds (payment_status 'simulated_pending') must be confirmed by then,
   * Stripe holds ('requires_payment') align with the Checkout Session.
   * Null once confirmed / for free events.
   */
  expires_at?: string | null;
}
export interface Payment {
  provider: string; status: string; amountCents: number; currency?: string;
  /** Present only with Stripe: redirect the browser here to pay. */
  checkoutUrl?: string; checkoutSessionId?: string;
}
export interface BookResponse {
  reservation: Reservation;
  seat: Seat;
  payment: Payment;
  /** Hold TTL in seconds for pending_payment holds; null when confirmed
   *  immediately (free event). reservation.expires_at is authoritative. */
  holdTtlSeconds: number | null;
}
interface AuthResponse {
  token: string; accessToken: string; refreshToken: string; user: User;
}

@Injectable({ providedIn: 'root' })
export class ApiService {
  private http = inject(HttpClient);
  private router = inject(Router);
  readonly user = signal<User | null>(JSON.parse(localStorage.getItem('user') || 'null'));
  private socket: Socket | null = null;
  /** Single in-flight refresh, shared by concurrent 401s (no stampede). */
  private refreshInFlight: Promise<boolean> | null = null;

  private headers() {
    const token = localStorage.getItem('token');
    return { headers: new HttpHeaders(token ? { Authorization: `Bearer ${token}` } : {}) };
  }

  /**
   * Run a request; on 401 token_expired, refresh the session ONCE and retry
   * the original request with the new access token. If refresh fails, the
   * session is cleared and the user is sent to login.
   */
  private async request<T>(run: () => Promise<T>): Promise<T> {
    try {
      return await run();
    } catch (e) {
      const expired = e instanceof HttpErrorResponse
        && e.status === 401 && e.error?.error === 'token_expired';
      if (!expired || !localStorage.getItem('refreshToken')) throw e;
      if (!(await this.refreshSession())) throw e;
      return run(); // retry once — a second 401 surfaces to the caller
    }
  }
  private get<T>(path: string) {
    return this.request(() =>
      firstValueFrom(this.http.get<T>(`${API_BASE}${path}`, this.headers())));
  }
  private post<T>(path: string, body: unknown) {
    return this.request(() =>
      firstValueFrom(this.http.post<T>(`${API_BASE}${path}`, body, this.headers())));
  }
  /** Auth endpoints: no auto-refresh retry (a 401 here is a real failure). */
  private authPost<T>(path: string, body: unknown) {
    return firstValueFrom(this.http.post<T>(`${API_BASE}${path}`, body));
  }

  private storeSession(res: AuthResponse) {
    localStorage.setItem('token', res.accessToken || res.token);
    localStorage.setItem('refreshToken', res.refreshToken);
    localStorage.setItem('user', JSON.stringify(res.user));
    this.user.set(res.user);
  }
  private clearSession() {
    localStorage.removeItem('token');
    localStorage.removeItem('refreshToken');
    localStorage.removeItem('user');
    this.user.set(null);
  }

  private refreshSession(): Promise<boolean> {
    this.refreshInFlight ??= (async () => {
      try {
        const refreshToken = localStorage.getItem('refreshToken');
        if (!refreshToken) return false;
        const res = await this.authPost<AuthResponse>('/api/auth/refresh', { refreshToken });
        this.storeSession(res);
        return true;
      } catch {
        this.clearSession();
        await this.router.navigateByUrl('/login');
        return false;
      } finally {
        this.refreshInFlight = null;
      }
    })();
    return this.refreshInFlight;
  }

  async login(email: string, password: string) {
    const res = await this.authPost<AuthResponse>('/api/auth/login', { email, password });
    this.storeSession(res); return res.user;
  }
  async register(name: string, email: string, password: string) {
    const res = await this.authPost<AuthResponse>('/api/auth/register', { name, email, password });
    this.storeSession(res); return res.user;
  }
  async logout() {
    const refreshToken = localStorage.getItem('refreshToken');
    try {
      if (refreshToken) await this.authPost('/api/auth/logout', { refreshToken });
    } catch { /* server unreachable — still clear the local session */ }
    this.clearSession();
  }

  events(query: EventQuery = {}) {
    const params = new URLSearchParams();
    if (query.q) params.set('q', query.q);
    if (query.city) params.set('city', query.city);
    if (query.page) params.set('page', String(query.page));
    if (query.limit) params.set('limit', String(query.limit));
    if (query.sort) params.set('sort', query.sort);
    const qs = params.toString();
    return this.get<{ events: EventItem[]; pagination: Pagination }>(
      `/api/events${qs ? `?${qs}` : ''}`);
  }
  event(id: string) { return this.get<{ event: EventItem; slots: Slot[] }>(`/api/events/${id}`); }
  seats(slotId: string) { return this.get<{ seats: Seat[] }>(`/api/slots/${slotId}/seats`); }
  book(seatId: string) {
    return this.post<BookResponse>('/api/reservations', { seatId });
  }
  /** Confirm a simulated seat hold before it expires (409 for Stripe holds,
   *  410 once the hold has expired). Idempotent if already confirmed. */
  confirmReservation(id: string) {
    return this.post<{ reservation: Reservation; seat: Seat }>(
      `/api/reservations/${id}/confirm`, {});
  }
  myBookings() { return this.get<{ reservations: Reservation[] }>('/api/reservations/me'); }
  cancel(id: string) {
    return this.request(() =>
      firstValueFrom(this.http.delete(`${API_BASE}/api/reservations/${id}`, this.headers())));
  }
  venues() { return this.get<{ venues: Array<{ id: string; name: string; city: string }> }>('/api/venues'); }
  createVenue(body: unknown) { return this.post('/api/venues', body); }
  createEvent(body: unknown) { return this.post<{ event: EventItem }>('/api/events', body); }
  createSlot(eventId: string, body: unknown) { return this.post(`/api/events/${eventId}/slots`, body); }

  /** Live seat updates: join the slot room, server pushes `seat:updated`. */
  watchSlot(slotId: string, onSeat: (seat: Seat) => void): () => void {
    if (environment.demo) {
      // Demo build: simulated visitors feed the same handler (no socket).
      // Loaded lazily so the mock store stays out of the real bundle.
      let unsubscribe: (() => void) | null = null;
      let cancelled = false;
      void import('../demo/mock-store').then(({ demoStore }) => {
        if (!cancelled) unsubscribe = demoStore.watchSlot(slotId, onSeat);
      });
      return () => { cancelled = true; unsubscribe?.(); };
    }
    this.socket ??= io(API_BASE, { transports: ['websocket'] });
    this.socket.emit('join-slot', slotId);
    this.socket.on('seat:updated', onSeat);
    return () => { this.socket?.emit('leave-slot', slotId); this.socket?.off('seat:updated', onSeat); };
  }
}
