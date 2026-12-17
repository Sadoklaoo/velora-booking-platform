import cors from 'cors';
import express, { type NextFunction, type Request, type Response } from 'express';
import { createServer, type Server as HttpServer } from 'http';
import { Server as SocketServer } from 'socket.io';
import swaggerUi from 'swagger-ui-express';
import { z } from 'zod';
import { hashPassword, requireAdmin, requireAuth, signToken, verifyPassword } from './auth';
import type { DbPool } from './db';
import { openApiSpec } from './openapi';
import { createPaymentIntent } from './payments';

const uuid = z.string().uuid();
const asyncH = (fn: (req: Request, res: Response) => Promise<unknown>) =>
  (req: Request, res: Response, next: NextFunction) => fn(req, res).catch(next);

export function createApp(db: DbPool): { app: express.Express; server: HttpServer; io: SocketServer } {
  const app = express();
  const server = createServer(app);
  const io = new SocketServer(server, { cors: { origin: '*' } });

  app.use(cors());
  app.use(express.json());
  app.use('/api/docs', swaggerUi.serve, swaggerUi.setup(openApiSpec as any));
  app.get('/api/openapi.json', (_req, res) => res.json(openApiSpec));

  // Clients join a slot room to receive live seat updates for that seat map.
  io.on('connection', (socket) => {
    socket.on('join-slot', (slotId: string) => { if (typeof slotId === 'string') socket.join(`slot:${slotId}`); });
    socket.on('leave-slot', (slotId: string) => { if (typeof slotId === 'string') socket.leave(`slot:${slotId}`); });
  });
  const emitSeat = (slotId: string, seat: unknown) => io.to(`slot:${slotId}`).emit('seat:updated', seat);

  app.get('/health', asyncH(async (_req, res) => {
    await db.query('SELECT 1');
    res.json({ status: 'ok', service: 'booking-platform-api', time: new Date().toISOString() });
  }));

  // ---- Auth -------------------------------------------------------------
  const creds = z.object({
    email: z.string().email(), password: z.string().min(8), name: z.string().min(1).optional(),
  });
  app.post('/api/auth/register', asyncH(async (req, res) => {
    const body = creds.extend({ name: z.string().min(1) }).parse(req.body);
    const existing = await db.query('SELECT id FROM users WHERE email = $1', [body.email.toLowerCase()]);
    if (existing.rows.length) return res.status(409).json({ error: 'Email already registered' });
    const { rows } = await db.query(
      'INSERT INTO users (email, name, password_hash) VALUES ($1,$2,$3) RETURNING id, email, name, role',
      [body.email.toLowerCase(), body.name, await hashPassword(body.password)]);
    const user = rows[0];
    return res.status(201).json({ token: signToken(user), user });
  }));
  app.post('/api/auth/login', asyncH(async (req, res) => {
    const body = creds.parse(req.body);
    const { rows } = await db.query('SELECT * FROM users WHERE email = $1', [body.email.toLowerCase()]);
    const row = rows[0];
    if (!row || !(await verifyPassword(body.password, row.password_hash)))
      return res.status(401).json({ error: 'Invalid email or password' });
    const user = { id: row.id, email: row.email, name: row.name, role: row.role };
    return res.json({ token: signToken(user), user });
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
  app.get('/api/events', asyncH(async (_req, res) => {
    const { rows } = await db.query(
      `SELECT e.*, v.name AS venue_name, v.city AS venue_city
       FROM events e JOIN venues v ON v.id = e.venue_id ORDER BY e.starts_at`);
    res.json({ events: rows });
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
    try {
      await client.query('BEGIN');
      // Atomic claim: only one concurrent transaction can flip available -> booked.
      // The row lock + status predicate make double-booking impossible; the
      // partial unique index on reservations is a second line of defence.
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
      const seat = claimed.rows[0];
      const price = await client.query(
        `SELECT e.price_cents FROM seats se JOIN slots s ON s.id = se.slot_id
         JOIN events e ON e.id = s.event_id WHERE se.id = $1`, [seatId]);
      const payment = await createPaymentIntent(price.rows[0]?.price_cents ?? 0);
      const reservation = (await client.query(
        `INSERT INTO reservations (user_id, seat_id, payment_status) VALUES ($1,$2,$3) RETURNING *`,
        [req.user!.id, seatId, payment.status])).rows[0];
      await client.query('COMMIT');
      emitSeat(seat.slot_id, seat);
      return res.status(201).json({ reservation, seat, payment });
    } catch (e: any) {
      await client.query('ROLLBACK').catch(() => undefined);
      if (e?.code === '23505') return res.status(409).json({ error: 'Seat already booked' });
      throw e;
    } finally { client.release(); }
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
      const cancelled = await client.query(
        `UPDATE reservations SET status = 'cancelled'
         WHERE id = $1 AND user_id = $2 AND status = 'confirmed' RETURNING *`,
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

  // ---- Payments (simulated / Stripe-ready stub) --------------------------
  app.post('/api/payments/intent', requireAuth, asyncH(async (req, res) => {
    const { amountCents } = z.object({ amountCents: z.number().int().min(0) }).parse(req.body);
    res.status(201).json({ payment: await createPaymentIntent(amountCents) });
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
