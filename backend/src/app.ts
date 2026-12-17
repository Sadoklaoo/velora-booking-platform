import cors from 'cors';
import express, { type NextFunction, type Request, type Response } from 'express';
import { rateLimit } from 'express-rate-limit';
import { createServer, type Server as HttpServer } from 'http';
import { Server as SocketServer } from 'socket.io';
import swaggerUi from 'swagger-ui-express';
import { z } from 'zod';
import {
  hashPassword, issueTokenPair, requireAdmin, requireAuth, resolveAuthConfig,
  revokeRefreshToken, rotateRefreshToken, verifyPassword,
  type AuthConfigOverrides,
} from './auth';
import type { DbPool } from './db';
import { openApiSpec } from './openapi';
import {
  createCheckoutSession, createPaymentIntent, resolvePaymentConfig, verifyStripeWebhook,
  type PaymentConfig, type PaymentConfigOverrides,
} from './payments';

const uuid = z.string().uuid();
const asyncH = (fn: (req: Request, res: Response) => Promise<unknown>) =>
  (req: Request, res: Response, next: NextFunction) => fn(req, res).catch(next);

export interface RateLimitOptions {
  /** Window length in ms (default 15 min, env RATE_LIMIT_WINDOW_MS). */
  windowMs?: number;
  /** General /api limit per IP per window (default 300, env RATE_LIMIT_MAX). */
  max?: number;
  /** Stricter login/register/refresh limit (default 20, env AUTH_RATE_LIMIT_MAX). */
  authMax?: number;
  /** Set false to disable rate limiting entirely (tests, local debugging). */
  enabled?: boolean;
}

export interface AppOptions {
  /** Payment config overrides — tests inject a fake Stripe client here. */
  payments?: PaymentConfigOverrides;
  /** Access/refresh token lifetimes — tests inject short TTLs here. */
  auth?: AuthConfigOverrides;
  /** Rate limits — tests inject a low auth limit to observe 429s. */
  rateLimit?: RateLimitOptions;
}

function positiveInt(value: string | undefined, fallback: number): number {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback;
}

export function createApp(
  db: DbPool,
  options: AppOptions = {},
): { app: express.Express; server: HttpServer; io: SocketServer } {
  // Throws at startup if PAYMENT_PROVIDER=stripe but the key is missing/live.
  const payments: PaymentConfig = resolvePaymentConfig(process.env, options.payments);
  const authConfig = resolveAuthConfig(process.env, options.auth);
  const app = express();
  // Behind a reverse proxy (one hop), set TRUST_PROXY=1 so rate limiting
  // keys on the real client IP from X-Forwarded-For instead of the proxy's.
  // Left off by default: trusting the header without a proxy would let
  // clients spoof IPs and dodge the limits. Docker Compose here exposes the
  // API directly, so no proxy setting is needed locally.
  if (process.env.TRUST_PROXY) {
    const hops = Number(process.env.TRUST_PROXY);
    app.set('trust proxy', Number.isFinite(hops) ? hops : process.env.TRUST_PROXY === 'true');
  }
  // Rate limiting: generous general limit, strict auth limit. /health and
  // the Stripe webhook are registered BEFORE the general limiter (below) and
  // are therefore exempt — health checks and Stripe retries must never be
  // throttled. Disable with RATE_LIMIT_ENABLED=false or options.
  const rl = options.rateLimit ?? {};
  const rateLimitEnabled = rl.enabled ?? process.env.RATE_LIMIT_ENABLED !== 'false';
  const windowMs = rl.windowMs ?? positiveInt(process.env.RATE_LIMIT_WINDOW_MS, 15 * 60 * 1000);
  const tooMany = (_req: Request, res: Response) =>
    res.status(429).json({ error: 'Too many requests, please try again later.' });
  const limiter = (max: number) => rateLimit({
    windowMs, limit: max, standardHeaders: true, legacyHeaders: false,
    handler: tooMany,
    // We deliberately key on req.ip; silence the library's proxy-header
    // validation (TRUST_PROXY handling above is the operator's call).
    validate: { xForwardedForHeader: false, trustProxy: false },
  });
  const generalLimiter = rateLimitEnabled
    ? limiter(rl.max ?? positiveInt(process.env.RATE_LIMIT_MAX, 300))
    : (_req: Request, _res: Response, next: NextFunction) => next();
  const authLimiter = rateLimitEnabled
    ? limiter(rl.authMax ?? positiveInt(process.env.AUTH_RATE_LIMIT_MAX, 20))
    : (_req: Request, _res: Response, next: NextFunction) => next();
  const server = createServer(app);
  const io = new SocketServer(server, { cors: { origin: '*' } });

  app.use(cors());
  // Stripe webhook needs the RAW body for signature verification, so it is
  // registered with express.raw BEFORE the JSON parser (which would
  // otherwise consume/re-serialize the payload and break the signature).
  app.post('/api/payments/stripe/webhook',
    express.raw({ type: 'application/json' }),
    asyncH(async (req, res) => handleStripeWebhook(req, res)));
  app.use(express.json());
  app.use('/api/docs', swaggerUi.serve, swaggerUi.setup(openApiSpec as any));
  app.get('/api/openapi.json', (_req, res) => res.json(openApiSpec));

  // Clients join a slot room to receive live seat updates for that seat map.
  io.on('connection', (socket) => {
    socket.on('join-slot', (slotId: string) => { if (typeof slotId === 'string') socket.join(`slot:${slotId}`); });
    socket.on('leave-slot', (slotId: string) => { if (typeof slotId === 'string') socket.leave(`slot:${slotId}`); });
  });
  const emitSeat = (slotId: string, seat: unknown) => io.to(`slot:${slotId}`).emit('seat:updated', seat);

  // ---- Stripe webhook: the ONLY place a pending_payment hold is resolved --
  // Idempotent by construction: every transition is
  // UPDATE ... WHERE status = 'pending_payment', so duplicate deliveries
  // (Stripe retries) find nothing to change and still return 200.
  async function handleStripeWebhook(req: Request, res: Response) {
    if (payments.provider !== 'stripe' || !payments.stripeWebhookSecret) {
      return res.status(500).json({ error: 'Stripe webhook is not configured (set PAYMENT_PROVIDER=stripe and STRIPE_WEBHOOK_SECRET)' });
    }
    const signature = req.headers['stripe-signature'];
    if (typeof signature !== 'string' || !Buffer.isBuffer(req.body)) {
      return res.status(400).json({ error: 'Missing Stripe signature' });
    }
    let event;
    try {
      event = verifyStripeWebhook(payments, req.body, signature);
    } catch {
      return res.status(400).json({ error: 'Invalid Stripe webhook signature' });
    }

    const object = event.data?.object ?? {};
    const reservationId: string | undefined =
      typeof object.metadata?.reservation_id === 'string' ? object.metadata.reservation_id : undefined;

    // Resolve which reservation this event refers to (metadata first, then
    // the stored Checkout Session / PaymentIntent ids as fallbacks).
    const findReservation = async (client: { query: DbPool['query'] }) => {
      if (reservationId && uuid.safeParse(reservationId).success) {
        const byId = await client.query('SELECT * FROM reservations WHERE id = $1', [reservationId]);
        if (byId.rows.length) return byId.rows[0];
      }
      if (event.type.startsWith('checkout.session.') && typeof object.id === 'string') {
        const bySession = await client.query(
          'SELECT * FROM reservations WHERE stripe_checkout_session_id = $1', [object.id]);
        if (bySession.rows.length) return bySession.rows[0];
      }
      if (event.type.startsWith('payment_intent.') && typeof object.id === 'string') {
        const byIntent = await client.query(
          'SELECT * FROM reservations WHERE stripe_payment_intent_id = $1', [object.id]);
        if (byIntent.rows.length) return byIntent.rows[0];
      }
      return null;
    };

    const confirm = async () => {
      const client = await db.connect();
      try {
        await client.query('BEGIN');
        const found = await findReservation(client);
        if (!found) { await client.query('ROLLBACK'); return; }
        const paymentIntentId = typeof object.payment_intent === 'string' ? object.payment_intent : null;
        const updated = await client.query(
          `UPDATE reservations
             SET status = 'confirmed', payment_status = 'paid',
                 stripe_payment_intent_id = COALESCE($2, stripe_payment_intent_id)
           WHERE id = $1 AND status = 'pending_payment' RETURNING *`,
          [found.id, paymentIntentId]);
        if (!updated.rows.length) { await client.query('ROLLBACK'); return; } // duplicate webhook
        const seat = (await client.query(
          'SELECT id, slot_id, label, status FROM seats WHERE id = $1',
          [updated.rows[0].seat_id])).rows[0];
        await client.query('COMMIT');
        if (seat) emitSeat(seat.slot_id, seat); // seat stays booked
      } catch (e) { await client.query('ROLLBACK').catch(() => undefined); throw e; }
      finally { client.release(); }
    };

    const release = async (paymentStatus: 'expired' | 'failed') => {
      const client = await db.connect();
      try {
        await client.query('BEGIN');
        const found = await findReservation(client);
        if (!found) { await client.query('ROLLBACK'); return; }
        const updated = await client.query(
          `UPDATE reservations SET status = 'cancelled', payment_status = $2
           WHERE id = $1 AND status = 'pending_payment' RETURNING *`,
          [found.id, paymentStatus]);
        if (!updated.rows.length) { await client.query('ROLLBACK'); return; } // duplicate webhook
        const seat = (await client.query(
          `UPDATE seats SET status = 'available' WHERE id = $1 AND status = 'booked'
           RETURNING id, slot_id, label, status`,
          [updated.rows[0].seat_id])).rows[0];
        await client.query('COMMIT');
        if (seat) emitSeat(seat.slot_id, seat);
      } catch (e) { await client.query('ROLLBACK').catch(() => undefined); throw e; }
      finally { client.release(); }
    };

    switch (event.type) {
      case 'checkout.session.completed':
        // Only a paid session confirms. Async payment methods can complete a
        // session unpaid first; those confirm via async_payment_succeeded in
        // a fuller integration — here we simply do not confirm yet.
        if (object.payment_status === 'paid') await confirm();
        break;
      case 'checkout.session.expired':
        await release('expired');
        break;
      case 'payment_intent.payment_failed':
        await release('failed');
        break;
      default:
        break; // unknown/irrelevant events are acknowledged, not errors
    }
    return res.json({ received: true });
  }

  app.get('/health', asyncH(async (_req, res) => {
    await db.query('SELECT 1');
    res.json({ status: 'ok', service: 'booking-platform-api', time: new Date().toISOString() });
  }));

  // Everything under /api from here on is rate-limited (webhook + health
  // above are exempt; auth routes additionally get the strict limiter).
  app.use('/api', generalLimiter);

  // ---- Auth -------------------------------------------------------------
  const creds = z.object({
    email: z.string().email(), password: z.string().min(8), name: z.string().min(1).optional(),
  });
  app.post('/api/auth/register', authLimiter, asyncH(async (req, res) => {
    const body = creds.extend({ name: z.string().min(1) }).parse(req.body);
    const existing = await db.query('SELECT id FROM users WHERE email = $1', [body.email.toLowerCase()]);
    if (existing.rows.length) return res.status(409).json({ error: 'Email already registered' });
    const { rows } = await db.query(
      'INSERT INTO users (email, name, password_hash) VALUES ($1,$2,$3) RETURNING id, email, name, role',
      [body.email.toLowerCase(), body.name, await hashPassword(body.password)]);
    return res.status(201).json(await issueTokenPair(db, rows[0], authConfig));
  }));
  app.post('/api/auth/login', authLimiter, asyncH(async (req, res) => {
    const body = creds.parse(req.body);
    const { rows } = await db.query('SELECT * FROM users WHERE email = $1', [body.email.toLowerCase()]);
    const row = rows[0];
    if (!row || !(await verifyPassword(body.password, row.password_hash)))
      return res.status(401).json({ error: 'Invalid email or password' });
    const user = { id: row.id, email: row.email, name: row.name, role: row.role };
    return res.json(await issueTokenPair(db, user, authConfig));
  }));
  // Rotating refresh: each use revokes the presented token and issues a new
  // pair in the same family. Reusing an old token revokes the whole family.
  app.post('/api/auth/refresh', authLimiter, asyncH(async (req, res) => {
    const { refreshToken } = z.object({ refreshToken: z.string().min(1) }).parse(req.body);
    const result = await rotateRefreshToken(db, refreshToken, authConfig);
    if (!result.ok) {
      return res.status(401).json({
        error: result.reason === 'expired' ? 'refresh_token_expired' : 'invalid_refresh_token',
        message: result.reason === 'reuse'
          ? 'Refresh token reuse detected — session revoked, please log in again'
          : 'Refresh token is invalid or expired, please log in again',
      });
    }
    return res.json(result.pair);
  }));
  // Logout revokes the token's whole family. Idempotent: unknown or missing
  // tokens still return 200 so clients can always clear their session.
  app.post('/api/auth/logout', asyncH(async (req, res) => {
    const { refreshToken } = z.object({ refreshToken: z.string().min(1).optional() })
      .parse(req.body ?? {});
    if (refreshToken) await revokeRefreshToken(db, refreshToken);
    return res.json({ ok: true });
  }));
  app.get('/api/auth/me', requireAuth, (req, res) => res.json({ user: req.user }));

  // ---- Venues & events --------------------------------------------------
  app.get('/api/venues', asyncH(async (_req, res) => {
    const { rows } = await db.query('SELECT * FROM venues ORDER BY name');
    res.json({ venues: rows });
  }));
  app.post('/api/venues', requireAuth, requireAdmin, asyncH(async (req, res) => {
    const body = z.object({ name: z.string().min(1), city: z.string().min(1), address: z.string().default('') }).parse(req.body);
    const { rows } = await db.query('INSERT INTO venues (name, city, address) VALUES ($1,$2,$3) RETURNING *',
      [body.name, body.city, body.address]);
    res.status(201).json({ venue: rows[0] });
  }));
  // Paginated, searchable event catalogue. Response keeps the original
  // { events: [...] } shape (Flutter reads ['events']) and adds pagination.
  const eventsQuery = z.object({
    q: z.string().trim().max(100).optional(),
    city: z.string().trim().max(100).optional(),
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(50).default(12),
    sort: z.enum(['starts_at_asc', 'starts_at_desc', 'price_asc', 'price_desc'])
      .default('starts_at_asc'),
  });
  app.get('/api/events', asyncH(async (req, res) => {
    const { q, city, page, limit, sort } = eventsQuery.parse(req.query);
    const where: string[] = [];
    const params: unknown[] = [];
    if (q) {
      // Escape LIKE wildcards so a literal % or _ in the search stays literal.
      const pattern = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
      params.push(pattern);
      const p = `$${params.length}`;
      where.push(
        // Backslash is LIKE's default escape character in PostgreSQL.
        `(e.title ILIKE ${p} OR e.description ILIKE ${p}
          OR v.name ILIKE ${p} OR v.city ILIKE ${p})`);
    }
    if (city) {
      params.push(city);
      where.push(`LOWER(v.city) = LOWER($${params.length})`);
    }
    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const orderBy = {
      starts_at_asc: 'e.starts_at ASC, e.id ASC',
      starts_at_desc: 'e.starts_at DESC, e.id ASC',
      price_asc: 'e.price_cents ASC, e.starts_at ASC, e.id ASC',
      price_desc: 'e.price_cents DESC, e.starts_at ASC, e.id ASC',
    }[sort];
    const fromSql = `FROM events e JOIN venues v ON v.id = e.venue_id ${whereSql}`;
    const total = Number((await db.query(
      `SELECT COUNT(*)::int AS total ${fromSql}`, params)).rows[0].total ?? 0);
    const { rows } = await db.query(
      `SELECT e.*, v.name AS venue_name, v.city AS venue_city ${fromSql}
       ORDER BY ${orderBy} LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, limit, (page - 1) * limit]);
    const totalPages = total === 0 ? 0 : Math.ceil(total / limit);
    return res.json({
      events: rows,
      pagination: {
        page, limit, total, totalPages,
        hasNext: page < totalPages, hasPrev: page > 1,
      },
    });
  }));
  app.post('/api/events', requireAuth, requireAdmin, asyncH(async (req, res) => {
    const body = z.object({
      venueId: uuid, title: z.string().min(1), description: z.string().default(''),
      startsAt: z.string().datetime(), priceCents: z.number().int().min(0).default(0),
    }).parse(req.body);
    const { rows } = await db.query(
      'INSERT INTO events (venue_id, title, description, starts_at, price_cents) VALUES ($1,$2,$3,$4,$5) RETURNING *',
      [body.venueId, body.title, body.description, body.startsAt, body.priceCents]);
    res.status(201).json({ event: rows[0] });
  }));
  app.get('/api/events/:id', asyncH(async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return res.status(400).json({ error: 'Invalid event id' });
    const ev = await db.query(
      `SELECT e.*, v.name AS venue_name, v.city AS venue_city FROM events e
       JOIN venues v ON v.id = e.venue_id WHERE e.id = $1`, [req.params.id]);
    if (!ev.rows.length) return res.status(404).json({ error: 'Event not found' });
    const slots = await db.query(
      'SELECT * FROM slots WHERE event_id = $1 ORDER BY starts_at', [req.params.id]);
    const withCounts = [];
    for (const slot of slots.rows) {
      const counts = await db.query(
        `SELECT COUNT(*)::int AS seat_count,
                SUM(CASE WHEN status = 'available' THEN 1 ELSE 0 END)::int AS available_count
         FROM seats WHERE slot_id = $1`, [slot.id]);
      withCounts.push({ ...slot, seat_count: counts.rows[0].seat_count ?? 0,
        available_count: counts.rows[0].available_count ?? 0 });
    }
    return res.json({ event: ev.rows[0], slots: withCounts });
  }));
  app.post('/api/events/:id/slots', requireAuth, requireAdmin, asyncH(async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return res.status(400).json({ error: 'Invalid event id' });
    const body = z.object({
      startsAt: z.string().datetime(),
      rows: z.number().int().min(1).max(26).default(5),
      seatsPerRow: z.number().int().min(1).max(50).default(10),
    }).parse(req.body);
    const client = await db.connect();
    try {
      await client.query('BEGIN');
      const slot = (await client.query(
        'INSERT INTO slots (event_id, starts_at) VALUES ($1,$2) RETURNING *',
        [req.params.id, body.startsAt])).rows[0];
      for (let r = 0; r < body.rows; r++)
        for (let n = 1; n <= body.seatsPerRow; n++)
          await client.query('INSERT INTO seats (slot_id, label) VALUES ($1,$2)',
            [slot.id, `${String.fromCharCode(65 + r)}${n}`]);
      await client.query('COMMIT');
      return res.status(201).json({ slot, seatCount: body.rows * body.seatsPerRow });
    } catch (e) { await client.query('ROLLBACK'); throw e; } finally { client.release(); }
  }));
  app.get('/api/slots/:id/seats', asyncH(async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return res.status(400).json({ error: 'Invalid slot id' });
    const { rows } = await db.query(
      'SELECT id, slot_id, label, status FROM seats WHERE slot_id = $1', [req.params.id]);
    // Natural sort so A2 comes before A10 (plain ORDER BY label is lexicographic).
    rows.sort((a: any, b: any) => a.label.localeCompare(b.label, undefined, { numeric: true }));
    res.json({ seats: rows });
  }));

  // ---- Reservations: the concurrency-safe core --------------------------
  app.post('/api/reservations', requireAuth, asyncH(async (req, res) => {
    const { seatId } = z.object({ seatId: uuid }).parse(req.body);
    const client = await db.connect();
    let seat: any; let reservation: any; let priceCents = 0; let eventTitle = '';
    try {
      await client.query('BEGIN');
      // Atomic claim: only one concurrent transaction can flip available -> booked.
      // The row lock + status predicate make double-booking impossible; the
      // partial unique index on reservations is a second line of defence.
      // With Stripe the seat stays 'booked' while payment is pending, so the
      // hold itself prevents double-booking during checkout.
      const claimed = await client.query(
        `UPDATE seats SET status = 'booked' WHERE id = $1 AND status = 'available'
         RETURNING id, slot_id, label, status`, [seatId]);
      if (!claimed.rows.length) {
        await client.query('ROLLBACK');
        const exists = await db.query('SELECT id FROM seats WHERE id = $1', [seatId]);
        return exists.rows.length
          ? res.status(409).json({ error: 'Seat already booked' })
          : res.status(404).json({ error: 'Seat not found' });
      }
      seat = claimed.rows[0];
      const price = await client.query(
        `SELECT e.price_cents, e.title FROM seats se JOIN slots s ON s.id = se.slot_id
         JOIN events e ON e.id = s.event_id WHERE se.id = $1`, [seatId]);
      priceCents = price.rows[0]?.price_cents ?? 0;
      eventTitle = price.rows[0]?.title ?? 'Event ticket';

      if (payments.provider === 'stripe' && priceCents > 0) {
        // Hold first, charge second: reservation is pending_payment until the
        // signed webhook confirms it. Free events skip Stripe entirely.
        reservation = (await client.query(
          `INSERT INTO reservations
             (user_id, seat_id, status, payment_status, amount_cents, currency)
           VALUES ($1,$2,'pending_payment','requires_payment',$3,$4) RETURNING *`,
          [req.user!.id, seatId, priceCents, payments.currency])).rows[0];
      } else if (priceCents === 0) {
        reservation = (await client.query(
          `INSERT INTO reservations
             (user_id, seat_id, status, payment_status, amount_cents, currency)
           VALUES ($1,$2,'confirmed','free',0,$3) RETURNING *`,
          [req.user!.id, seatId, payments.currency])).rows[0];
      } else {
        const payment = await createPaymentIntent(priceCents, payments);
        reservation = (await client.query(
          `INSERT INTO reservations
             (user_id, seat_id, status, payment_status, amount_cents, currency)
           VALUES ($1,$2,'confirmed',$3,$4,$5) RETURNING *`,
          [req.user!.id, seatId, payment.status, priceCents, payments.currency])).rows[0];
        await client.query('COMMIT');
        emitSeat(seat.slot_id, seat);
        return res.status(201).json({ reservation, seat, payment });
      }
      await client.query('COMMIT');
    } catch (e: any) {
      await client.query('ROLLBACK').catch(() => undefined);
      if (e?.code === '23505') return res.status(409).json({ error: 'Seat already booked' });
      throw e;
    } finally { client.release(); }

    emitSeat(seat.slot_id, seat);

    if (reservation.status !== 'pending_payment') {
      // Free event: confirmed immediately, no checkout.
      return res.status(201).json({
        reservation, seat,
        payment: { provider: payments.provider, status: 'free', amountCents: 0, currency: payments.currency },
      });
    }

    // Stripe: create the Checkout Session OUTSIDE the DB transaction (never
    // hold a transaction open across a network call). If session creation
    // fails, compensate: cancel the hold and free the seat, so a seat is
    // never left held with no way to pay for it.
    try {
      const session = await createCheckoutSession(payments, {
        reservationId: reservation.id,
        userId: req.user!.id,
        seatId,
        eventTitle,
        amountCents: priceCents,
      });
      const stored = await db.query(
        `UPDATE reservations SET stripe_checkout_session_id = $2
         WHERE id = $1 AND status = 'pending_payment' RETURNING *`,
        [reservation.id, session.id]);
      if (stored.rows.length) reservation = stored.rows[0];
      return res.status(201).json({
        reservation, seat,
        payment: {
          provider: 'stripe', status: 'requires_payment', amountCents: priceCents,
          currency: payments.currency, checkoutUrl: session.checkoutUrl,
          checkoutSessionId: session.id,
        },
      });
    } catch (e) {
      console.error('Stripe Checkout Session creation failed, releasing seat hold:', e);
      const rollbackClient = await db.connect();
      try {
        await rollbackClient.query('BEGIN');
        await rollbackClient.query(
          `UPDATE reservations SET status = 'cancelled', payment_status = 'failed'
           WHERE id = $1 AND status = 'pending_payment'`, [reservation.id]);
        const freed = (await rollbackClient.query(
          `UPDATE seats SET status = 'available' WHERE id = $1 AND status = 'booked'
           RETURNING id, slot_id, label, status`, [seatId])).rows[0];
        await rollbackClient.query('COMMIT');
        if (freed) emitSeat(freed.slot_id, freed);
      } catch (rollbackError) {
        await rollbackClient.query('ROLLBACK').catch(() => undefined);
        console.error('Failed to release seat hold after Stripe error:', rollbackError);
      } finally { rollbackClient.release(); }
      return res.status(502).json({ error: 'Payment provider unavailable — seat released, please try again' });
    }
  }));
  app.get('/api/reservations/me', requireAuth, asyncH(async (req, res) => {
    const { rows } = await db.query(
      `SELECT r.*, se.label AS seat_label, se.slot_id, e.title AS event_title, e.starts_at, v.name AS venue_name
       FROM reservations r JOIN seats se ON se.id = r.seat_id
       JOIN slots s ON s.id = se.slot_id JOIN events e ON e.id = s.event_id
       JOIN venues v ON v.id = e.venue_id
       WHERE r.user_id = $1 ORDER BY r.created_at DESC`, [req.user!.id]);
    res.json({ reservations: rows });
  }));
  app.delete('/api/reservations/:id', requireAuth, asyncH(async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return res.status(400).json({ error: 'Invalid reservation id' });
    const client = await db.connect();
    try {
      await client.query('BEGIN');
      // Confirmed bookings and unpaid pending_payment holds can both be
      // cancelled by their owner; either way the seat goes back on sale.
      // (If a Stripe session for a cancelled hold is somehow paid later, the
      // webhook only transitions pending_payment rows, so it cannot
      // resurrect the booking — that payment would need a manual refund.)
      const cancelled = await client.query(
        `UPDATE reservations SET status = 'cancelled'
         WHERE id = $1 AND user_id = $2 AND status IN ('confirmed','pending_payment') RETURNING *`,
        [req.params.id, req.user!.id]);
      if (!cancelled.rows.length) {
        await client.query('ROLLBACK');
        return res.status(404).json({ error: 'Active reservation not found' });
      }
      const seat = (await client.query(
        `UPDATE seats SET status = 'available' WHERE id = $1 RETURNING id, slot_id, label, status`,
        [cancelled.rows[0].seat_id])).rows[0];
      await client.query('COMMIT');
      emitSeat(seat.slot_id, seat);
      return res.json({ reservation: cancelled.rows[0], seat });
    } catch (e) { await client.query('ROLLBACK').catch(() => undefined); throw e; }
    finally { client.release(); }
  }));

  // ---- Payments ----------------------------------------------------------
  // Simulated intent (demo/CI). With Stripe, payment is a Checkout Session
  // created by POST /api/reservations and confirmed by the webhook above.
  app.post('/api/payments/intent', requireAuth, asyncH(async (req, res) => {
    const { amountCents } = z.object({ amountCents: z.number().int().min(0) }).parse(req.body);
    if (payments.provider === 'stripe') {
      return res.status(400).json({
        error: 'Stripe payments are created during booking: POST /api/reservations returns payment.checkoutUrl',
      });
    }
    return res.status(201).json({ payment: await createPaymentIntent(amountCents, payments) });
  }));

  app.use((_req, res) => res.status(404).json({ error: 'Not found' }));
  // Central error handler: validation -> 400, everything else -> 500 (no stack leak).
  app.use((err: any, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof z.ZodError) return res.status(400).json({ error: 'Validation failed', details: err.issues });
    if (err?.code === '23503') return res.status(400).json({ error: 'Referenced resource does not exist' });
    console.error(err);
    return res.status(500).json({ error: 'Internal server error' });
  });

  return { app, server, io };
}
