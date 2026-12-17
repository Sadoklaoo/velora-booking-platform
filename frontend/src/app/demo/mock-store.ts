/**
 * In-browser mock API for the public Velora demo (demo build only).
 *
 * This store mirrors the real backend's HTTP contract — including the
 * seat-hold flow — so the unchanged Angular pages work against it:
 *
 *   POST   /api/auth/login | register   -> { token, accessToken, refreshToken, user }
 *   POST   /api/auth/refresh            -> rotates the refresh token
 *   POST   /api/auth/logout             -> revokes the refresh token
 *   GET    /api/events?q=&city=&page=&limit=&sort=
 *                                       -> { events, pagination {…} }
 *   GET    /api/events/:id              -> { event, slots[] }
 *   GET    /api/slots/:id/seats         -> { seats: [{ id, slot_id, label, status }] }
 *   POST   /api/reservations { seatId } -> paid: 201 hold (pending_payment /
 *                                          simulated_pending, expires_at = +5 min,
 *                                          holdTtlSeconds: 300);
 *                                          free: confirmed immediately
 *   POST   /api/reservations/:id/confirm-> confirmed / simulated_paid,
 *                                          expires_at null; 410 hold_expired
 *                                          once the deadline has passed
 *   DELETE /api/reservations/:id        -> cancel booking / release hold
 *   GET    /api/reservations/me         -> { reservations }
 *   GET/POST /api/venues, POST /api/events, POST /api/events/:id/slots (admin)
 *
 * Live seat updates: `watchSlot()` feeds the same handler the real
 * Socket.io `seat:updated` event feeds. A timer simulates other visitors
 * booking/releasing seats in the viewed slot (occasionally other slots).
 *
 * State is in-memory only and resets on page reload — by design for a demo.
 * Nothing here runs in the real build: the interceptor is only registered
 * when environment.demo is true, and timers only start from demo paths.
 */
import type { EventItem, Reservation, Seat, Slot, User } from '../services/api.service';

export const DEMO_HOLD_TTL_SECONDS = 300;

export class DemoHttpError extends Error {
  constructor(
    readonly status: number,
    readonly body: { error: string; message: string },
  ) {
    super(body.message);
  }
}

interface Venue { id: string; name: string; city: string }
interface DemoUser extends User { password: string }
interface DemoSlot { id: string; event_id: string; starts_at: string }
interface DemoReservation extends Reservation {
  user_id: string;
  slot_id: string;
  created_at: number;
}
interface RefreshRecord { userId: string; family: string; valid: boolean }

const err = (status: number, code: string, message: string) =>
  new DemoHttpError(status, { error: code, message });

/** Deterministic RNG so the seeded seat maps look the same on every load. */
function mulberry32(seed: number) {
  return () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const inDays = (days: number, hour: number, minute = 0): string => {
  const d = new Date();
  d.setDate(d.getDate() + days);
  d.setHours(hour, minute, 0, 0);
  return d.toISOString();
};

interface SeedEvent {
  title: string; description: string; venue: number; // index into venues
  priceCents: number; slots: Array<{ days: number; hour: number; minute?: number }>;
  rows: number; seatsPerRow: number; bookedRatio: number;
}

const SEED_VENUES: Array<Omit<Venue, 'id'>> = [
  { name: 'Danube Concert Hall', city: 'Budapest' },
  { name: 'Palace of Arts — Bartók Hall', city: 'Budapest' },
  { name: 'A38 Ship', city: 'Budapest' },
  { name: 'Wiener Konzerthaus', city: 'Vienna' },
  { name: 'Rudolfinum — Dvořák Hall', city: 'Prague' },
  { name: 'Slovak Philharmonic — Reduta', city: 'Bratislava' },
  { name: 'Berliner Philharmonie', city: 'Berlin' },
];

const SEED_EVENTS: SeedEvent[] = [
  { title: 'Budapest Jazz Evening', venue: 0, priceCents: 3900, rows: 6, seatsPerRow: 12, bookedRatio: 0.32,
    description: 'A late-night set from the Danube Quartet — standards, originals and a guest vocalist, in the hall that made them famous.',
    slots: [{ days: 3, hour: 20 }, { days: 4, hour: 20 }] },
  { title: 'Bartók: Concerto for Orchestra', venue: 1, priceCents: 5400, rows: 8, seatsPerRow: 12, bookedRatio: 0.45,
    description: 'The Festival Orchestra plays Bartók’s Concerto for Orchestra and the Romanian Folk Dances, conducted by a returning favourite.',
    slots: [{ days: 5, hour: 19, minute: 30 }] },
  { title: 'Open Mic & New Voices (Free)', venue: 2, priceCents: 0, rows: 5, seatsPerRow: 10, bookedRatio: 0.28,
    description: 'Free entry, first come first served. Twelve emerging acts, one ship, no ticket price — just reserve your seat.',
    slots: [{ days: 2, hour: 19 }, { days: 9, hour: 19 }] },
  { title: 'Vienna Chamber Nights: Mozart & Haydn', venue: 3, priceCents: 6800, rows: 7, seatsPerRow: 12, bookedRatio: 0.38,
    description: 'String quartets by Mozart and Haydn performed on period instruments in the Mozart Hall.',
    slots: [{ days: 6, hour: 19, minute: 30 }] },
  { title: 'Dvořák: New World Symphony', venue: 4, priceCents: 4900, rows: 8, seatsPerRow: 12, bookedRatio: 0.52,
    description: 'The Czech Philharmonic returns home with Dvořák’s Ninth — the Largo in the hall it was written for.',
    slots: [{ days: 7, hour: 19, minute: 30 }, { days: 8, hour: 19, minute: 30 }] },
  { title: 'Bratislava Piano Recital', venue: 5, priceCents: 3200, rows: 6, seatsPerRow: 10, bookedRatio: 0.22,
    description: 'Chopin nocturnes and Liszt’s Hungarian Rhapsodies in the intimate Reduta hall.',
    slots: [{ days: 4, hour: 18 }] },
  { title: 'Berlin Philharmonic: Mahler 5', venue: 6, priceCents: 8900, rows: 8, seatsPerRow: 12, bookedRatio: 0.61,
    description: 'Mahler’s Fifth Symphony — the famous Adagietto — in the vineyard terraces of the Philharmonie.',
    slots: [{ days: 10, hour: 20 }] },
  { title: 'Danube Sunset Sessions', venue: 2, priceCents: 2400, rows: 5, seatsPerRow: 12, bookedRatio: 0.35,
    description: 'Electronic and downtempo sets as the sun sets over the river. Standing room at the bar, seats on the deck.',
    slots: [{ days: 1, hour: 18, minute: 30 }, { days: 8, hour: 18, minute: 30 }] },
  { title: 'Hungarian Folk Ensemble — Dance House', venue: 0, priceCents: 2900, rows: 6, seatsPerRow: 12, bookedRatio: 0.18,
    description: 'Fiddles, cimbalom and dancers from Transylvania — a táncház evening for the whole family.',
    slots: [{ days: 11, hour: 19 }] },
  { title: 'Tech Talks: Building Real-Time Systems', venue: 1, priceCents: 1500, rows: 6, seatsPerRow: 12, bookedRatio: 0.41,
    description: 'WebSockets, concurrency control and the race conditions that bite in production — three talks and a panel.',
    slots: [{ days: 12, hour: 17 }] },
  { title: 'Vienna Waltz Gala', venue: 3, priceCents: 7600, rows: 7, seatsPerRow: 12, bookedRatio: 0.47,
    description: 'Strauss waltzes and polkas with dancers from the State Ballet. Black tie encouraged, not required.',
    slots: [{ days: 13, hour: 20 }] },
  { title: 'Prague Spring: Young Soloists', venue: 4, priceCents: 3600, rows: 6, seatsPerRow: 12, bookedRatio: 0.26,
    description: 'Competition laureates play Mendelssohn and Saint-Saëns concertos with the Prague Symphony.',
    slots: [{ days: 14, hour: 19, minute: 30 }] },
  { title: 'Bratislava Jazz Days — Opening Night', venue: 5, priceCents: 4400, rows: 6, seatsPerRow: 10, bookedRatio: 0.33,
    description: 'The festival opens with a big band tribute to Duke Ellington and a late jam session.',
    slots: [{ days: 15, hour: 20 }] },
  { title: 'Chamber Music by Candlelight', venue: 0, priceCents: 4200, rows: 5, seatsPerRow: 10, bookedRatio: 0.29,
    description: 'Bach suites and Schubert quartets by candlelight — no amplification, just the room.',
    slots: [{ days: 16, hour: 20, minute: 30 }, { days: 17, hour: 20, minute: 30 }] },
];

class DemoStore {
  private seeded = false;
  private venues: Venue[] = [];
  private events: EventItem[] = [];
  private slots: DemoSlot[] = [];
  private seats: Seat[] = [];
  private reservations: DemoReservation[] = [];
  private users: DemoUser[] = [];
  private accessTokens = new Map<string, string>(); // token -> userId
  private refreshTokens = new Map<string, RefreshRecord>();
  private counter = 0;
  /** Seats taken by simulated other visitors (safe for them to release). */
  private simulatedBooked = new Set<string>();
  private watchers = new Map<string, Set<(seat: Seat) => void>>();
  private simulationTimer: ReturnType<typeof setTimeout> | null = null;
  private expiryTimer: ReturnType<typeof setInterval> | null = null;

  private id(prefix: string): string {
    return `${prefix}-${++this.counter}`;
  }

  private ensureSeeded(): void {
    if (this.seeded) return;
    this.seeded = true;
    const rand = mulberry32(20261217);

    this.users = [
      { id: 'user-demo', email: 'demo@example.com', name: 'Demo User', role: 'user', password: 'Demo123!' },
      { id: 'user-admin', email: 'admin@example.com', name: 'Demo Admin', role: 'admin', password: 'Admin123!' },
    ];
    this.venues = SEED_VENUES.map((v, i) => ({ id: `venue-${i + 1}`, ...v }));

    SEED_EVENTS.forEach((seed, i) => {
      const venue = this.venues[seed.venue];
      const event: EventItem = {
        id: `event-${i + 1}`,
        title: seed.title,
        description: seed.description,
        starts_at: inDays(seed.slots[0].days, seed.slots[0].hour, seed.slots[0].minute ?? 0),
        price_cents: seed.priceCents,
        venue_name: venue.name,
        venue_city: venue.city,
      };
      this.events.push(event);
      seed.slots.forEach((s, j) => {
        const slot: DemoSlot = {
          id: `slot-${i + 1}-${j + 1}`,
          event_id: event.id,
          starts_at: inDays(s.days, s.hour, s.minute ?? 0),
        };
        this.slots.push(slot);
        for (let r = 0; r < seed.rows; r++) {
          for (let n = 1; n <= seed.seatsPerRow; n++) {
            const label = `${String.fromCharCode(65 + r)}${n}`;
            this.seats.push({
              id: `seat-${slot.id}-${label}`,
              slot_id: slot.id,
              label,
              status: rand() < seed.bookedRatio ? 'booked' : 'available',
            });
          }
        }
      });
    });

    // Free expired holds promptly even while the visitor just watches.
    this.expiryTimer ??= setInterval(() => this.expireHolds(), 1000);
  }

  // ---------- helpers ----------

  private publicUser(u: DemoUser): User {
    return { id: u.id, email: u.email, name: u.name, role: u.role };
  }

  private issueSession(user: DemoUser, family = this.id('family')) {
    const accessToken = `demo-access-${this.id('tok')}-${Math.random().toString(36).slice(2, 10)}`;
    const refreshToken = `demo-refresh-${this.id('tok')}-${Math.random().toString(36).slice(2, 10)}`;
    this.accessTokens.set(accessToken, user.id);
    this.refreshTokens.set(refreshToken, { userId: user.id, family, valid: true });
    return { token: accessToken, accessToken, refreshToken, user: this.publicUser(user) };
  }

  private requireUser(authHeader: string | null): DemoUser {
    const token = authHeader?.replace(/^Bearer\s+/i, '');
    const userId = token ? this.accessTokens.get(token) : undefined;
    const user = this.users.find((u) => u.id === userId);
    if (!user) {
      // token_expired triggers the app's refresh-and-retry path; after a page
      // reload the in-memory store has forgotten the session, so refresh
      // fails cleanly and the app sends the visitor back to login.
      throw err(401, 'token_expired', 'Your session expired — please log in again.');
    }
    return user;
  }

  private requireAdmin(authHeader: string | null): DemoUser {
    const user = this.requireUser(authHeader);
    if (user.role !== 'admin') throw err(403, 'forbidden', 'An admin account is required.');
    return user;
  }

  private emitSeat(seat: Seat): void {
    const copy = { ...seat };
    this.watchers.get(seat.slot_id)?.forEach((fn) => fn(copy));
  }

  /** Lazy + timer-driven hold expiry: cancel, free the seat, broadcast. */
  private expireHolds(now = Date.now()): void {
    for (const r of this.reservations) {
      if (r.status === 'pending_payment' && r.expires_at
          && new Date(r.expires_at).getTime() <= now) {
        r.status = 'cancelled';
        r.payment_status = 'expired';
        r.expires_at = null;
        const seat = this.seats.find((s) => s.id === r.seat_id);
        if (seat && seat.status === 'booked') {
          seat.status = 'available';
          this.emitSeat(seat);
        }
      }
    }
  }

  private slotView(slot: DemoSlot): Slot {
    const seats = this.seats.filter((s) => s.slot_id === slot.id);
    return {
      id: slot.id,
      starts_at: slot.starts_at,
      seat_count: seats.length,
      available_count: seats.filter((s) => s.status === 'available').length,
    };
  }

  private reservationView(r: DemoReservation): Reservation {
    const { user_id: _u, slot_id: _s, created_at: _c, ...view } = r;
    return { ...view };
  }

  // ---------- live simulation ("other visitors") ----------

  /**
   * Demo equivalent of the Socket.io join-slot / seat:updated pair: registers
   * the same handler the real socket feeds, and runs a timer that books and
   * releases seats like other visitors would. Returns an unsubscribe fn.
   */
  watchSlot(slotId: string, onSeat: (seat: Seat) => void): () => void {
    this.ensureSeeded();
    const set = this.watchers.get(slotId) ?? new Set();
    set.add(onSeat);
    this.watchers.set(slotId, set);
    this.scheduleSimulation();
    return () => {
      set.delete(onSeat);
      if (!set.size) this.watchers.delete(slotId);
      if (!this.watchers.size && this.simulationTimer) {
        clearTimeout(this.simulationTimer);
        this.simulationTimer = null;
      }
    };
  }

  private scheduleSimulation(): void {
    if (this.simulationTimer || !this.watchers.size) return;
    const delay = 3500 + Math.random() * 4500; // a change every ~4–8s
    this.simulationTimer = setTimeout(() => {
      this.simulationTimer = null;
      this.simulateVisitor();
      this.scheduleSimulation();
    }, delay);
  }

  private simulateVisitor(): void {
    this.expireHolds();
    const watched = [...this.watchers.keys()];
    if (!watched.length) return;
    // Mostly the slot being viewed; occasionally another slot, so counts
    // elsewhere move too.
    const slotId = Math.random() < 0.8
      ? watched[Math.floor(Math.random() * watched.length)]
      : this.slots[Math.floor(Math.random() * this.slots.length)]?.id;
    if (!slotId) return;

    const slotSeats = this.seats.filter((s) => s.slot_id === slotId);
    const available = slotSeats.filter((s) => s.status === 'available');
    const releasable = slotSeats.filter((s) => this.simulatedBooked.has(s.id));
    // Never let simulated visitors take the hall over: keep a healthy
    // number of seats available for the actual visitor.
    const floor = Math.max(6, Math.ceil(slotSeats.length * 0.15));
    const book = available.length > floor
      && (releasable.length === 0 || Math.random() < 0.65);

    if (book) {
      const seat = available[Math.floor(Math.random() * available.length)];
      seat.status = 'booked';
      this.simulatedBooked.add(seat.id);
      this.emitSeat(seat);
    } else if (releasable.length) {
      const seat = releasable[Math.floor(Math.random() * releasable.length)];
      seat.status = 'available';
      this.simulatedBooked.delete(seat.id);
      this.emitSeat(seat);
    }
  }

  // ---------- HTTP contract ----------

  handle(
    method: string,
    rawUrl: string,
    body: any,
    authHeader: string | null,
  ): { status: number; body: unknown } {
    this.ensureSeeded();
    const url = new URL(rawUrl);
    const path = url.pathname.replace(/\/$/, '') || '/';
    const seg = path.split('/').filter(Boolean); // e.g. ['api','events','event-1']

    // --- auth ---
    if (method === 'POST' && path === '/api/auth/login') {
      const email = String(body?.email ?? '').trim().toLowerCase();
      const password = String(body?.password ?? '');
      const known = this.users.find((u) => u.email === email);
      if (known) {
        if (known.password !== password) {
          throw err(401, 'invalid_credentials', 'Invalid email or password.');
        }
        return { status: 200, body: this.issueSession(known) };
      }
      // Demo convenience: any other email/password logs in as a demo user.
      const name = email.split('@')[0].replace(/[._-]+/g, ' ').trim() || 'Demo Visitor';
      const user: DemoUser = {
        id: this.id('user'), email,
        name: name.replace(/\b\w/g, (c) => c.toUpperCase()),
        role: 'user', password,
      };
      this.users.push(user);
      return { status: 200, body: this.issueSession(user) };
    }

    if (method === 'POST' && path === '/api/auth/register') {
      const email = String(body?.email ?? '').trim().toLowerCase();
      const password = String(body?.password ?? '');
      const name = String(body?.name ?? '').trim();
      if (!email || password.length < 8 || !name) {
        throw err(400, 'validation_error', 'Name, email and a password of at least 8 characters are required.');
      }
      const existing = this.users.find((u) => u.email === email);
      if (existing) {
        if (existing.password === password) {
          return { status: 200, body: this.issueSession(existing) };
        }
        throw err(409, 'email_taken', 'An account with this email already exists — log in instead.');
      }
      const user: DemoUser = { id: this.id('user'), email, name, role: 'user', password };
      this.users.push(user);
      return { status: 201, body: this.issueSession(user) };
    }

    if (method === 'POST' && path === '/api/auth/refresh') {
      const record = this.refreshTokens.get(String(body?.refreshToken ?? ''));
      if (!record) throw err(401, 'invalid_refresh_token', 'Session expired — please log in again.');
      if (!record.valid) {
        // Reuse of a rotated token revokes the whole family (as in the API).
        for (const r of this.refreshTokens.values()) {
          if (r.family === record.family) r.valid = false;
        }
        throw err(401, 'refresh_token_reused', 'Session expired — please log in again.');
      }
      record.valid = false; // rotate
      const user = this.users.find((u) => u.id === record.userId)!;
      return { status: 200, body: this.issueSession(user, record.family) };
    }

    if (method === 'POST' && path === '/api/auth/logout') {
      const record = this.refreshTokens.get(String(body?.refreshToken ?? ''));
      if (record) {
        for (const r of this.refreshTokens.values()) {
          if (r.family === record.family) r.valid = false;
        }
      }
      return { status: 200, body: { ok: true } };
    }

    // --- venues ---
    if (method === 'GET' && path === '/api/venues') {
      return { status: 200, body: { venues: this.venues.map((v) => ({ ...v })) } };
    }
    if (method === 'POST' && path === '/api/venues') {
      this.requireAdmin(authHeader);
      const venue: Venue = {
        id: this.id('venue'),
        name: String(body?.name ?? '').trim(),
        city: String(body?.city ?? '').trim(),
      };
      if (!venue.name || !venue.city) {
        throw err(400, 'validation_error', 'Venue name and city are required.');
      }
      this.venues.push(venue);
      return { status: 201, body: { venue } };
    }

    // --- events ---
    if (method === 'GET' && path === '/api/events') {
      this.expireHolds();
      const q = (url.searchParams.get('q') ?? '').trim().toLowerCase();
      const city = (url.searchParams.get('city') ?? '').trim().toLowerCase();
      const sort = url.searchParams.get('sort') ?? 'starts_at_asc';
      const page = Math.max(1, Number(url.searchParams.get('page')) || 1);
      const limit = Math.min(50, Math.max(1, Number(url.searchParams.get('limit')) || 12));

      let list = this.events.filter((e) => {
        if (city && e.venue_city.toLowerCase() !== city) return false;
        if (!q) return true;
        return [e.title, e.description, e.venue_name, e.venue_city]
          .some((f) => f.toLowerCase().includes(q));
      });
      const byStart = (a: EventItem, b: EventItem) =>
        a.starts_at.localeCompare(b.starts_at);
      list = [...list].sort((a, b) => {
        switch (sort) {
          case 'starts_at_desc': return byStart(b, a);
          case 'price_asc': return a.price_cents - b.price_cents || byStart(a, b);
          case 'price_desc': return b.price_cents - a.price_cents || byStart(a, b);
          default: return byStart(a, b);
        }
      });

      const total = list.length;
      const totalPages = Math.max(1, Math.ceil(total / limit));
      const safePage = Math.min(page, totalPages);
      return {
        status: 200,
        body: {
          events: list.slice((safePage - 1) * limit, safePage * limit)
            .map((e) => ({ ...e })),
          pagination: {
            page: safePage, limit, total, totalPages,
            hasNext: safePage < totalPages, hasPrev: safePage > 1,
          },
        },
      };
    }

    if (method === 'POST' && path === '/api/events') {
      this.requireAdmin(authHeader);
      const venue = this.venues.find((v) => v.id === body?.venueId);
      if (!venue) throw err(400, 'validation_error', 'Unknown venue.');
      const event: EventItem = {
        id: this.id('event'),
        title: String(body?.title ?? '').trim(),
        description: String(body?.description ?? ''),
        starts_at: String(body?.startsAt ?? new Date().toISOString()),
        price_cents: Math.max(0, Math.round(Number(body?.priceCents) || 0)),
        venue_name: venue.name,
        venue_city: venue.city,
      };
      if (!event.title) throw err(400, 'validation_error', 'Event title is required.');
      this.events.push(event);
      return { status: 201, body: { event: { ...event } } };
    }

    if (method === 'GET' && seg.length === 3 && seg[1] === 'events') {
      this.expireHolds();
      const event = this.events.find((e) => e.id === seg[2]);
      if (!event) throw err(404, 'not_found', 'Event not found.');
      const slots = this.slots.filter((s) => s.event_id === event.id)
        .sort((a, b) => a.starts_at.localeCompare(b.starts_at))
        .map((s) => this.slotView(s));
      return { status: 200, body: { event: { ...event }, slots } };
    }

    if (method === 'POST' && seg.length === 4 && seg[1] === 'events' && seg[3] === 'slots') {
      this.requireAdmin(authHeader);
      const event = this.events.find((e) => e.id === seg[2]);
      if (!event) throw err(404, 'not_found', 'Event not found.');
      const rows = Math.min(26, Math.max(1, Math.round(Number(body?.rows) || 5)));
      const perRow = Math.min(50, Math.max(1, Math.round(Number(body?.seatsPerRow) || 10)));
      const slot: DemoSlot = {
        id: this.id('slot'), event_id: event.id,
        starts_at: String(body?.startsAt ?? event.starts_at),
      };
      this.slots.push(slot);
      for (let r = 0; r < rows; r++) {
        for (let n = 1; n <= perRow; n++) {
          const label = `${String.fromCharCode(65 + r)}${n}`;
          this.seats.push({
            id: `seat-${slot.id}-${label}`, slot_id: slot.id, label, status: 'available',
          });
        }
      }
      return { status: 201, body: { slot: this.slotView(slot) } };
    }

    // --- seats ---
    if (method === 'GET' && seg.length === 4 && seg[1] === 'slots' && seg[3] === 'seats') {
      this.expireHolds();
      const slot = this.slots.find((s) => s.id === seg[2]);
      if (!slot) throw err(404, 'not_found', 'Slot not found.');
      const seats = this.seats.filter((s) => s.slot_id === slot.id)
        .map((s) => ({ ...s }));
      return { status: 200, body: { seats } };
    }

    // --- reservations (booking + seat holds) ---
    if (method === 'POST' && path === '/api/reservations') {
      const user = this.requireUser(authHeader);
      this.expireHolds();
      const seat = this.seats.find((s) => s.id === body?.seatId);
      if (!seat) throw err(404, 'not_found', 'Seat not found.');
      if (seat.status !== 'available') {
        throw err(409, 'seat_unavailable', 'Seat already booked.');
      }
      const slot = this.slots.find((s) => s.id === seat.slot_id)!;
      const event = this.events.find((e) => e.id === slot.event_id)!;
      const free = event.price_cents === 0;

      seat.status = 'booked';
      this.simulatedBooked.delete(seat.id);
      const reservation: DemoReservation = {
        id: this.id('reservation'),
        user_id: user.id,
        slot_id: slot.id,
        seat_id: seat.id,
        seat_label: seat.label,
        event_title: event.title,
        starts_at: slot.starts_at,
        venue_name: event.venue_name,
        status: free ? 'confirmed' : 'pending_payment',
        payment_status: free ? 'free' : 'simulated_pending',
        amount_cents: event.price_cents,
        currency: 'eur',
        expires_at: free
          ? null
          : new Date(Date.now() + DEMO_HOLD_TTL_SECONDS * 1000).toISOString(),
        created_at: Date.now(),
      };
      this.reservations.push(reservation);
      this.emitSeat(seat);
      return {
        status: 201,
        body: {
          reservation: this.reservationView(reservation),
          seat: { ...seat },
          payment: {
            provider: 'simulated',
            status: free ? 'free' : 'simulated_pending',
            amountCents: event.price_cents,
            currency: 'eur',
          },
          holdTtlSeconds: free ? null : DEMO_HOLD_TTL_SECONDS,
        },
      };
    }

    if (method === 'GET' && path === '/api/reservations/me') {
      const user = this.requireUser(authHeader);
      this.expireHolds();
      const reservations = this.reservations
        .filter((r) => r.user_id === user.id)
        .sort((a, b) => b.created_at - a.created_at)
        .map((r) => this.reservationView(r));
      return { status: 200, body: { reservations } };
    }

    if (method === 'POST' && seg.length === 4 && seg[1] === 'reservations' && seg[3] === 'confirm') {
      const user = this.requireUser(authHeader);
      const r = this.reservations.find((x) => x.id === seg[2] && x.user_id === user.id);
      if (!r) throw err(404, 'not_found', 'Reservation not found.');
      if (r.status === 'confirmed') {
        const seat = this.seats.find((s) => s.id === r.seat_id)!;
        return { status: 200, body: { reservation: this.reservationView(r), seat: { ...seat } } };
      }
      const expired = r.status !== 'pending_payment'
        || !r.expires_at
        || new Date(r.expires_at).getTime() <= Date.now();
      this.expireHolds();
      if (expired || r.status !== 'pending_payment') {
        throw err(410, 'hold_expired', 'This seat hold has expired — the seat has been released.');
      }
      r.status = 'confirmed';
      r.payment_status = 'simulated_paid';
      r.expires_at = null;
      const seat = this.seats.find((s) => s.id === r.seat_id)!;
      return { status: 200, body: { reservation: this.reservationView(r), seat: { ...seat } } };
    }

    if (method === 'DELETE' && seg.length === 3 && seg[1] === 'reservations') {
      const user = this.requireUser(authHeader);
      this.expireHolds();
      const r = this.reservations.find((x) => x.id === seg[2] && x.user_id === user.id);
      if (!r || r.status === 'cancelled') {
        throw err(404, 'not_found', 'Reservation not found.');
      }
      r.status = 'cancelled';
      r.payment_status = 'cancelled';
      r.expires_at = null;
      const seat = this.seats.find((s) => s.id === r.seat_id);
      if (seat && seat.status === 'booked') {
        seat.status = 'available';
        this.emitSeat(seat);
      }
      return { status: 200, body: { reservation: this.reservationView(r) } };
    }

    throw err(404, 'not_found', 'Not found.');
  }
}

export const demoStore = new DemoStore();
