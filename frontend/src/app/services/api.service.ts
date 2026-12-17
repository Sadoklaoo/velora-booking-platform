import { HttpClient, HttpHeaders } from '@angular/common/http';
import { Injectable, inject, signal } from '@angular/core';
import { io, type Socket } from 'socket.io-client';
import { firstValueFrom } from 'rxjs';

/** API base — point this at the deployed backend in production. */
export const API_BASE = 'http://localhost:3000';

export interface User { id: string; email: string; name: string; role: 'user' | 'admin' }
export interface EventItem {
  id: string; title: string; description: string; starts_at: string;
  price_cents: number; venue_name: string; venue_city: string;
}
export interface Slot { id: string; starts_at: string; seat_count: number; available_count: number }
export interface Seat { id: string; slot_id: string; label: string; status: 'available' | 'booked' }
export interface Reservation {
  id: string; status: string; seat_label: string; event_title: string;
  starts_at: string; venue_name: string; payment_status: string;
  amount_cents?: number | null; currency?: string | null;
}
export interface Payment {
  provider: string; status: string; amountCents: number; currency?: string;
  /** Present only with Stripe: redirect the browser here to pay. */
  checkoutUrl?: string; checkoutSessionId?: string;
}

@Injectable({ providedIn: 'root' })
export class ApiService {
  private http = inject(HttpClient);
  readonly user = signal<User | null>(JSON.parse(localStorage.getItem('user') || 'null'));
  private socket: Socket | null = null;

  private headers() {
    const token = localStorage.getItem('token');
    return { headers: new HttpHeaders(token ? { Authorization: `Bearer ${token}` } : {}) };
  }
  private get<T>(path: string) { return firstValueFrom(this.http.get<T>(`${API_BASE}${path}`, this.headers())); }
  private post<T>(path: string, body: unknown) {
    return firstValueFrom(this.http.post<T>(`${API_BASE}${path}`, body, this.headers()));
  }

  async login(email: string, password: string) {
    const res = await this.post<{ token: string; user: User }>('/api/auth/login', { email, password });
    localStorage.setItem('token', res.token); localStorage.setItem('user', JSON.stringify(res.user));
    this.user.set(res.user); return res.user;
  }
  async register(name: string, email: string, password: string) {
    const res = await this.post<{ token: string; user: User }>('/api/auth/register', { name, email, password });
    localStorage.setItem('token', res.token); localStorage.setItem('user', JSON.stringify(res.user));
    this.user.set(res.user); return res.user;
  }
  logout() { localStorage.removeItem('token'); localStorage.removeItem('user'); this.user.set(null); }

  events() { return this.get<{ events: EventItem[] }>('/api/events'); }
  event(id: string) { return this.get<{ event: EventItem; slots: Slot[] }>(`/api/events/${id}`); }
  seats(slotId: string) { return this.get<{ seats: Seat[] }>(`/api/slots/${slotId}/seats`); }
  book(seatId: string) {
    return this.post<{ reservation: Reservation; payment: Payment }>('/api/reservations', { seatId });
  }
  myBookings() { return this.get<{ reservations: Reservation[] }>('/api/reservations/me'); }
  cancel(id: string) {
    return firstValueFrom(this.http.delete(`${API_BASE}/api/reservations/${id}`, this.headers()));
  }
  venues() { return this.get<{ venues: Array<{ id: string; name: string; city: string }> }>('/api/venues'); }
  createVenue(body: unknown) { return this.post('/api/venues', body); }
  createEvent(body: unknown) { return this.post<{ event: EventItem }>('/api/events', body); }
  createSlot(eventId: string, body: unknown) { return this.post(`/api/events/${eventId}/slots`, body); }

  /** Live seat updates: join the slot room, server pushes `seat:updated`. */
  watchSlot(slotId: string, onSeat: (seat: Seat) => void): () => void {
    this.socket ??= io(API_BASE, { transports: ['websocket'] });
    this.socket.emit('join-slot', slotId);
    this.socket.on('seat:updated', onSeat);
    return () => { this.socket?.emit('leave-slot', slotId); this.socket?.off('seat:updated', onSeat); };
  }
}
