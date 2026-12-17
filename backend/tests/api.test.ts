import { randomUUID } from 'crypto';
import { DataType, newDb } from 'pg-mem';
import request from 'supertest';
import { io as ioClient } from 'socket.io-client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { migrate, type DbPool } from '../src/db';
import { seed } from '../src/seed';

/** Tests run the real SQL schema/queries against in-memory PostgreSQL (pg-mem),
 *  so CI needs no Docker. Production/docker-compose uses real PostgreSQL. */
function testDb(): DbPool {
  const mem = newDb({ noAstCoverageCheck: true });
  mem.public.registerFunction({
    name: 'gen_random_uuid', returns: DataType.uuid, implementation: () => randomUUID(), impure: true,
  });
  const { Pool } = mem.adapters.createPg();
  return new Pool() as unknown as DbPool;
}

let db: DbPool; let server: any; let base: string;
let adminToken: string; let userToken: string; let slotId: string; let seats: any[];

beforeAll(async () => {
  db = testDb();
  await migrate(db);
  await seed(db);
  const created = createApp(db);
  server = created.server;
  await new Promise<void>((r) => server.listen(0, r));
  base = `http://127.0.0.1:${server.address().port}`;
  adminToken = (await request(server).post('/api/auth/login')
    .send({ email: 'admin@example.com', password: 'Admin123!' })).body.token;
  userToken = (await request(server).post('/api/auth/login')
    .send({ email: 'demo@example.com', password: 'Demo123!' })).body.token;
  const events = (await request(server).get('/api/events')).body.events;
  const detail = (await request(server).get(`/api/events/${events[0].id}`)).body;
  slotId = detail.slots[0].id;
  seats = (await request(server).get(`/api/slots/${slotId}/seats`)).body.seats;
});
afterAll(async () => { await new Promise<void>((r) => server.close(() => r())); await db.end(); });

describe('health & docs', () => {
  it('GET /health', async () => {
    const res = await request(server).get('/health');
    expect(res.status).toBe(200); expect(res.body.status).toBe('ok');
  });
  it('serves OpenAPI spec', async () => {
    const res = await request(server).get('/api/openapi.json');
    expect(res.status).toBe(200); expect(res.body.paths['/api/reservations']).toBeTruthy();
  });
});

describe('auth', () => {
  it('registers, rejects duplicate email, rejects bad login', async () => {
    const ok = await request(server).post('/api/auth/register')
      .send({ email: 'new@example.com', password: 'Password1', name: 'New User' });
    expect(ok.status).toBe(201); expect(ok.body.token).toBeTruthy();
    const dup = await request(server).post('/api/auth/register')
      .send({ email: 'new@example.com', password: 'Password1', name: 'New User' });
    expect(dup.status).toBe(409);
    const bad = await request(server).post('/api/auth/login')
      .send({ email: 'demo@example.com', password: 'wrong-password' });
    expect(bad.status).toBe(401);
    const noToken = await request(server).get('/api/reservations/me');
    expect(noToken.status).toBe(401);
  });
  it('validates input', async () => {
    const res = await request(server).post('/api/auth/register')
      .send({ email: 'not-an-email', password: 'short', name: '' });
    expect(res.status).toBe(400);
  });
});

describe('admin & catalogue', () => {
  it('non-admin cannot create venues; admin can create venue/event/slot', async () => {
    const denied = await request(server).post('/api/venues')
      .set('Authorization', `Bearer ${userToken}`).send({ name: 'X', city: 'Budapest' });
    expect(denied.status).toBe(403);
    const venue = await request(server).post('/api/venues')
      .set('Authorization', `Bearer ${adminToken}`).send({ name: 'Test Hall', city: 'Budapest' });
    expect(venue.status).toBe(201);
    const event = await request(server).post('/api/events')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ venueId: venue.body.venue.id, title: 'Test Event', startsAt: new Date(Date.now() + 864e5).toISOString(), priceCents: 1000 });
    expect(event.status).toBe(201);
    const slot = await request(server).post(`/api/events/${event.body.event.id}/slots`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ startsAt: new Date(Date.now() + 864e5).toISOString(), rows: 2, seatsPerRow: 5 });
    expect(slot.status).toBe(201); expect(slot.body.seatCount).toBe(10);
  });
  it('seed provides events with 50-seat maps', () => { expect(seats).toHaveLength(50); });
});

describe('reservations — concurrency safety (headline feature)', () => {
  it('10 parallel bookings for the SAME seat: exactly 1 succeeds, 9 get 409', async () => {
    const seat = seats[0];
    const results = await Promise.all(Array.from({ length: 10 }, () =>
      request(server).post('/api/reservations')
        .set('Authorization', `Bearer ${userToken}`).send({ seatId: seat.id })));
    const statuses = results.map((r) => r.status).sort();
    expect(statuses.filter((s) => s === 201)).toHaveLength(1);
    expect(statuses.filter((s) => s === 409)).toHaveLength(9);
    const mine = await request(server).get('/api/reservations/me')
      .set('Authorization', `Bearer ${userToken}`);
    // Paid simulated booking now creates a TTL hold, not an instant
    // confirmation (roadmap A) — exactly one active hold for the seat.
    const active = mine.body.reservations.filter(
      (r: any) => r.seat_id === seat.id && r.status === 'pending_payment');
    expect(active).toHaveLength(1);
    expect(active[0].payment_status).toBe('simulated_pending');
    expect(active[0].expires_at).toBeTruthy();
  });
  it('different seats can be booked in parallel', async () => {
    const results = await Promise.all(seats.slice(1, 6).map((s) =>
      request(server).post('/api/reservations')
        .set('Authorization', `Bearer ${userToken}`).send({ seatId: s.id })));
    expect(results.every((r) => r.status === 201)).toBe(true);
  });
  it('cancelling frees the seat for rebooking', async () => {
    const seat = seats[10];
    const booked = await request(server).post('/api/reservations')
      .set('Authorization', `Bearer ${userToken}`).send({ seatId: seat.id });
    expect(booked.status).toBe(201);
    const cancelled = await request(server).delete(`/api/reservations/${booked.body.reservation.id}`)
      .set('Authorization', `Bearer ${userToken}`);
    expect(cancelled.status).toBe(200); expect(cancelled.body.seat.status).toBe('available');
    const rebooked = await request(server).post('/api/reservations')
      .set('Authorization', `Bearer ${userToken}`).send({ seatId: seat.id });
    expect(rebooked.status).toBe(201);
  });
  it('unknown seat -> 404', async () => {
    const res = await request(server).post('/api/reservations')
      .set('Authorization', `Bearer ${userToken}`).send({ seatId: randomUUID() });
    expect(res.status).toBe(404);
  });
});

describe('real-time seat updates (WebSocket)', () => {
  it('broadcasts seat:updated to the slot room when a seat is booked', async () => {
    const seat = seats[20];
    const socket = ioClient(base, { transports: ['websocket'] });
    try {
      await new Promise<void>((resolve, reject) => {
        socket.on('connect', () => { socket.emit('join-slot', slotId); resolve(); });
        socket.on('connect_error', reject);
      });
      const update = new Promise<any>((resolve) => socket.on('seat:updated', resolve));
      // small delay so the join is processed server-side
      await new Promise((r) => setTimeout(r, 100));
      const res = await request(server).post('/api/reservations')
        .set('Authorization', `Bearer ${userToken}`).send({ seatId: seat.id });
      expect(res.status).toBe(201);
      const payload = await Promise.race([
        update, new Promise((_, rej) => setTimeout(() => rej(new Error('no socket event')), 5000))]);
      expect(payload.id).toBe(seat.id); expect(payload.status).toBe('booked');
    } finally { socket.close(); }
  });
});

describe('payments (simulated)', () => {
  it('creates a simulated payment intent, no real charge', async () => {
    const res = await request(server).post('/api/payments/intent')
      .set('Authorization', `Bearer ${userToken}`).send({ amountCents: 2500 });
    expect(res.status).toBe(201);
    expect(res.body.payment.provider).toBe('simulated');
    expect(res.body.payment.status).toBe('simulated_paid');
  });
});
