import { randomUUID } from 'crypto';
import { DataType, newDb } from 'pg-mem';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { migrate, type DbPool } from '../src/db';
import { resolveSeatHoldConfig } from '../src/holds';
import { seed } from '../src/seed';

/**
 * Seat holds with TTL (simulated flow, roadmap A):
 * paid booking -> pending_payment/simulated_pending hold with expires_at,
 * owner confirms within the TTL, otherwise lazy expiry + the sweeper
 * cancel the hold and free the seat. Expiry is simulated by backdating
 * expires_at in the DB (no real waiting, no timers in tests).
 */
function testDb(): DbPool {
  const mem = newDb({ noAstCoverageCheck: true });
  mem.public.registerFunction({
    name: 'gen_random_uuid', returns: DataType.uuid, implementation: () => randomUUID(), impure: true,
  });
  const { Pool } = mem.adapters.createPg();
  return new Pool() as unknown as DbPool;
}

let db: DbPool; let server: any; let sweepExpiredHolds: (now?: Date) => Promise<any[]>;
let userToken: string; let otherToken: string;
let paidSlotId: string; let paidSeats: any[]; let freeSeats: any[];
let seatCursor = 0;
const nextPaidSeat = () => paidSeats[seatCursor++];

const book = (seatId: string, token = userToken) =>
  request(server).post('/api/reservations')
    .set('Authorization', `Bearer ${token}`).send({ seatId });
const confirm = (id: string, token = userToken) =>
  request(server).post(`/api/reservations/${id}/confirm`)
    .set('Authorization', `Bearer ${token}`).send({});
async function myReservation(id: string, token = userToken) {
  const res = await request(server).get('/api/reservations/me')
    .set('Authorization', `Bearer ${token}`);
  return res.body.reservations.find((r: any) => r.id === id);
}
async function seatStatus(seatId: string) {
  const res = await request(server).get(`/api/slots/${paidSlotId}/seats`);
  return res.body.seats.find((s: any) => s.id === seatId)?.status;
}
/** Pretend the hold deadline has passed. */
const backdate = (id: string) => db.query(
  'UPDATE reservations SET expires_at = $2 WHERE id = $1',
  [id, new Date(Date.now() - 1000).toISOString()]);

beforeAll(async () => {
  db = testDb();
  await migrate(db);
  await seed(db);
  const created = createApp(db); // simulated provider, default 5-minute TTL
  server = created.server;
  sweepExpiredHolds = created.sweepExpiredHolds;
  await new Promise<void>((r) => server.listen(0, r));
  userToken = (await request(server).post('/api/auth/login')
    .send({ email: 'demo@example.com', password: 'Demo123!' })).body.token;
  otherToken = (await request(server).post('/api/auth/register')
    .send({ email: 'other@example.com', password: 'Password1', name: 'Other User' })).body.token;
  const events = (await request(server).get('/api/events')).body.events;
  const paid = events.find((e: any) => e.price_cents > 0);
  const free = events.find((e: any) => e.price_cents === 0);
  paidSlotId = (await request(server).get(`/api/events/${paid.id}`)).body.slots[0].id;
  paidSeats = (await request(server).get(`/api/slots/${paidSlotId}/seats`)).body.seats;
  const freeSlotId = (await request(server).get(`/api/events/${free.id}`)).body.slots[0].id;
  freeSeats = (await request(server).get(`/api/slots/${freeSlotId}/seats`)).body.seats;
});
afterAll(async () => { await new Promise<void>((r) => server.close(() => r())); await db.end(); });

describe('seat-hold config', () => {
  it('defaults to 5 min TTL / 30 s sweep and rejects out-of-range values', () => {
    expect(resolveSeatHoldConfig({} as NodeJS.ProcessEnv))
      .toEqual({ ttlMinutes: 5, ttlSeconds: 300, sweepSeconds: 30 });
    expect(resolveSeatHoldConfig(
      { SEAT_HOLD_TTL_MINUTES: '10', SEAT_HOLD_SWEEP_SECONDS: '15' } as NodeJS.ProcessEnv))
      .toEqual({ ttlMinutes: 10, ttlSeconds: 600, sweepSeconds: 15 });
    for (const bad of ['0', '61', '-1', 'abc', '2.5']) {
      expect(() => resolveSeatHoldConfig(
        { SEAT_HOLD_TTL_MINUTES: bad } as NodeJS.ProcessEnv), bad)
        .toThrow(/SEAT_HOLD_TTL_MINUTES must be an integer between 1 and 60/);
    }
    expect(() => resolveSeatHoldConfig(
      { SEAT_HOLD_SWEEP_SECONDS: '0' } as NodeJS.ProcessEnv))
      .toThrow(/SEAT_HOLD_SWEEP_SECONDS/);
  });
});

describe('simulated seat holds', () => {
  it('paid booking creates a hold (not confirmed) expiring after the TTL', async () => {
    const seat = nextPaidSeat();
    const before = Date.now();
    const res = await book(seat.id);
    expect(res.status).toBe(201);
    expect(res.body.reservation.status).toBe('pending_payment');
    expect(res.body.reservation.payment_status).toBe('simulated_pending');
    expect(res.body.holdTtlSeconds).toBe(300);
    expect(res.body.payment).toMatchObject({ provider: 'simulated', status: 'simulated_pending' });
    const expiresAt = new Date(res.body.reservation.expires_at).getTime();
    expect(expiresAt).toBeGreaterThanOrEqual(before + 300_000 - 1000);
    expect(expiresAt).toBeLessThanOrEqual(Date.now() + 300_000 + 1000);
    expect(await seatStatus(seat.id)).toBe('booked'); // held, nobody else can take it
    expect((await book(seat.id, otherToken)).status).toBe(409);
  });

  it('confirm within the TTL confirms + simulated_paid, and is idempotent', async () => {
    const seat = nextPaidSeat();
    const booked = await book(seat.id);
    const id = booked.body.reservation.id;
    const res = await confirm(id);
    expect(res.status).toBe(200);
    expect(res.body.reservation.status).toBe('confirmed');
    expect(res.body.reservation.payment_status).toBe('simulated_paid');
    expect(res.body.reservation.expires_at).toBeNull();
    expect(res.body.seat.status).toBe('booked');
    const again = await confirm(id); // idempotent
    expect(again.status).toBe(200);
    expect(again.body.reservation.status).toBe('confirmed');
    expect(await seatStatus(seat.id)).toBe('booked');
  });

  it('free events still confirm immediately with no hold', async () => {
    const res = await book(freeSeats[0].id);
    expect(res.status).toBe(201);
    expect(res.body.reservation.status).toBe('confirmed');
    expect(res.body.reservation.payment_status).toBe('free');
    expect(res.body.reservation.expires_at).toBeNull();
    expect(res.body.holdTtlSeconds).toBeNull();
  });

  it('confirm after expiry -> 410, seat freed and rebookable', async () => {
    const seat = nextPaidSeat();
    const booked = await book(seat.id);
    await backdate(booked.body.reservation.id);
    const res = await confirm(booked.body.reservation.id);
    expect(res.status).toBe(410);
    expect(res.body.code).toBe('hold_expired');
    const after = await myReservation(booked.body.reservation.id);
    expect(after.status).toBe('cancelled');
    expect(after.payment_status).toBe('expired');
    expect(await seatStatus(seat.id)).toBe('available');
    const rebooked = await book(seat.id, otherToken);
    expect(rebooked.status).toBe(201);
    expect(rebooked.body.reservation.status).toBe('pending_payment');
  });

  it('lazy expiry on seat-map fetch frees the seat (no sweeper run)', async () => {
    const seat = nextPaidSeat();
    const booked = await book(seat.id);
    await backdate(booked.body.reservation.id);
    // seatStatus() performs GET /api/slots/:id/seats — that read expires it.
    expect(await seatStatus(seat.id)).toBe('available');
    const after = await myReservation(booked.body.reservation.id);
    expect(after.status).toBe('cancelled');
    expect(after.payment_status).toBe('expired');
  });

  it('lazy expiry on booking attempt and on my-bookings', async () => {
    const seat = nextPaidSeat();
    const booked = await book(seat.id);
    await backdate(booked.body.reservation.id);
    // No seat-map fetch first: the booking attempt itself must expire the
    // stale hold instead of returning 409.
    const taken = await book(seat.id, otherToken);
    expect(taken.status).toBe(201);

    const seat2 = nextPaidSeat();
    const booked2 = await book(seat2.id);
    await backdate(booked2.body.reservation.id);
    const mine = await myReservation(booked2.body.reservation.id);
    expect(mine.status).toBe('cancelled');
    expect(mine.payment_status).toBe('expired');
  });

  it('sweeper function expires overdue holds only, exactly once', async () => {
    const staleSeat = nextPaidSeat();
    const freshSeat = nextPaidSeat();
    const stale = await book(staleSeat.id);
    const fresh = await book(freshSeat.id);
    await backdate(stale.body.reservation.id);
    const expired = await sweepExpiredHolds();
    expect(expired.map((e: any) => e.reservation.id)).toContain(stale.body.reservation.id);
    expect(expired.map((e: any) => e.reservation.id)).not.toContain(fresh.body.reservation.id);
    expect(await seatStatus(staleSeat.id)).toBe('available');
    expect(await seatStatus(freshSeat.id)).toBe('booked');
    expect((await myReservation(fresh.body.reservation.id)).status).toBe('pending_payment');
    expect(await sweepExpiredHolds()).toHaveLength(0); // nothing left to expire
  });

  it('double-hold race on the same seat: exactly one winner', async () => {
    const seat = nextPaidSeat();
    const results = await Promise.all(Array.from({ length: 10 }, (_, i) =>
      book(seat.id, i % 2 ? otherToken : userToken)));
    expect(results.filter((r) => r.status === 201)).toHaveLength(1);
    expect(results.filter((r) => r.status === 409)).toHaveLength(9);
    const winner = results.find((r) => r.status === 201)!;
    expect(winner.body.reservation.status).toBe('pending_payment');
    const active = (await db.query(
      `SELECT id FROM reservations WHERE seat_id = $1
        AND status IN ('confirmed','pending_payment')`, [seat.id])).rows;
    expect(active).toHaveLength(1);
  });

  it('cancelling (releasing) a hold frees the seat', async () => {
    const seat = nextPaidSeat();
    const booked = await book(seat.id);
    const cancelled = await request(server)
      .delete(`/api/reservations/${booked.body.reservation.id}`)
      .set('Authorization', `Bearer ${userToken}`);
    expect(cancelled.status).toBe(200);
    expect(cancelled.body.reservation.status).toBe('cancelled');
    expect(cancelled.body.reservation.payment_status).toBe('cancelled');
    expect(cancelled.body.reservation.expires_at).toBeNull();
    expect(cancelled.body.seat.status).toBe('available');
    expect((await book(seat.id, otherToken)).status).toBe(201);
    // Confirming the released hold is a clean 409, not a resurrection.
    const res = await confirm(booked.body.reservation.id);
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('reservation_cancelled');
  });

  it('confirm guards: non-owner 404, unknown 404, invalid id 400, no auth 401', async () => {
    const seat = nextPaidSeat();
    const booked = await book(seat.id);
    expect((await confirm(booked.body.reservation.id, otherToken)).status).toBe(404);
    expect((await confirm(randomUUID())).status).toBe(404);
    expect((await confirm('not-a-uuid')).status).toBe(400);
    const noAuth = await request(server)
      .post(`/api/reservations/${booked.body.reservation.id}/confirm`).send({});
    expect(noAuth.status).toBe(401);
    // The real owner can still confirm afterwards.
    expect((await confirm(booked.body.reservation.id)).status).toBe(200);
  });
});
