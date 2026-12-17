import { randomUUID } from 'crypto';
import { DataType, newDb } from 'pg-mem';
import Stripe from 'stripe';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { migrate, type DbPool } from '../src/db';
import { resolvePaymentConfig, type StripeLike } from '../src/payments';
import { seed } from '../src/seed';

/**
 * Stripe test-mode checkout, fully offline:
 * - a fake Stripe client is injected (session creation is captured, no network)
 * - webhook signatures are REAL: generated with the SDK's
 *   generateTestHeaderString and verified by constructEvent, exactly like
 *   production. The keys below are fake placeholders, not real credentials.
 */
const WEBHOOK_SECRET = 'whsec_fake_test_secret_for_unit_tests';
const signer = new Stripe('sk_test_fake_key_for_signature_tests_only');

function testDb(): DbPool {
  const mem = newDb({ noAstCoverageCheck: true });
  mem.public.registerFunction({
    name: 'gen_random_uuid', returns: DataType.uuid, implementation: () => randomUUID(), impure: true,
  });
  const { Pool } = mem.adapters.createPg();
  return new Pool() as unknown as DbPool;
}

const createdSessions: Array<Record<string, any>> = [];
let failNextSession = false;
const fakeStripe: StripeLike = {
  checkout: {
    sessions: {
      create: async (params) => {
        if (failNextSession) { failNextSession = false; throw new Error('fake Stripe outage'); }
        createdSessions.push(params);
        const id = `cs_test_fake_${createdSessions.length}`;
        return { id, url: `https://checkout.stripe.com/c/pay/${id}` };
      },
    },
  },
  webhooks: {
    constructEvent: (payload, signature, secret) =>
      signer.webhooks.constructEvent(payload, signature, secret) as any,
  },
};

let db: DbPool; let server: any; let sweepExpiredHolds: (now?: Date) => Promise<any[]>;
let userToken: string; let paidSeats: any[]; let freeSeats: any[];
let seatCursor = 0;
const nextPaidSeat = () => paidSeats[seatCursor++];

function signedWebhook(payloadObject: unknown) {
  const payload = JSON.stringify(payloadObject);
  const header = signer.webhooks.generateTestHeaderString({ payload, secret: WEBHOOK_SECRET });
  return request(server).post('/api/payments/stripe/webhook')
    .set('Content-Type', 'application/json')
    .set('stripe-signature', header)
    .send(payload);
}

async function book(seatId: string) {
  return request(server).post('/api/reservations')
    .set('Authorization', `Bearer ${userToken}`).send({ seatId });
}
async function myReservation(id: string) {
  const res = await request(server).get('/api/reservations/me')
    .set('Authorization', `Bearer ${userToken}`);
  return res.body.reservations.find((r: any) => r.id === id);
}
async function seatStatus(slotId: string, seatId: string) {
  const res = await request(server).get(`/api/slots/${slotId}/seats`);
  return res.body.seats.find((s: any) => s.id === seatId)?.status;
}
let paidSlotId: string;

beforeAll(async () => {
  db = testDb();
  await migrate(db);
  await seed(db);
  const created = createApp(db, {
    payments: {
      provider: 'stripe',
      stripeClient: fakeStripe,
      stripeWebhookSecret: WEBHOOK_SECRET,
      appBaseUrl: 'http://localhost:4200',
      currency: 'eur',
    },
  });
  server = created.server;
  sweepExpiredHolds = created.sweepExpiredHolds;
  await new Promise<void>((r) => server.listen(0, r));
  userToken = (await request(server).post('/api/auth/login')
    .send({ email: 'demo@example.com', password: 'Demo123!' })).body.token;
  const events = (await request(server).get('/api/events')).body.events;
  const paid = events.find((e: any) => e.price_cents > 0);
  const free = events.find((e: any) => e.price_cents === 0);
  const paidDetail = (await request(server).get(`/api/events/${paid.id}`)).body;
  paidSlotId = paidDetail.slots[0].id;
  paidSeats = (await request(server).get(`/api/slots/${paidSlotId}/seats`)).body.seats;
  const freeDetail = (await request(server).get(`/api/events/${free.id}`)).body;
  freeSeats = (await request(server).get(`/api/slots/${freeDetail.slots[0].id}/seats`)).body.seats;
});
afterAll(async () => { await new Promise<void>((r) => server.close(() => r())); await db.end(); });

describe('stripe config guardrails', () => {
  it('refuses stripe provider without a secret key, and refuses live keys', () => {
    expect(() => resolvePaymentConfig({ PAYMENT_PROVIDER: 'stripe' } as NodeJS.ProcessEnv))
      .toThrow(/STRIPE_SECRET_KEY is not set/);
    expect(() => resolvePaymentConfig(
      { PAYMENT_PROVIDER: 'stripe', STRIPE_SECRET_KEY: 'sk_live_not_allowed' } as NodeJS.ProcessEnv))
      .toThrow(/test-mode key/);
    expect(resolvePaymentConfig({} as NodeJS.ProcessEnv).provider).toBe('simulated');
  });
});

describe('stripe checkout booking flow', () => {
  it('holds the seat as pending_payment and returns a checkout URL', async () => {
    const seat = nextPaidSeat();
    const res = await book(seat.id);
    expect(res.status).toBe(201);
    expect(res.body.reservation.status).toBe('pending_payment');
    expect(res.body.reservation.payment_status).toBe('requires_payment');
    expect(res.body.reservation.amount_cents).toBe(2500);
    expect(res.body.reservation.stripe_checkout_session_id).toMatch(/^cs_test_fake_/);
    expect(res.body.payment.provider).toBe('stripe');
    expect(res.body.payment.checkoutUrl).toContain('checkout.stripe.com');
    // Hold deadline aligned to the 30-minute Checkout Session expiry.
    expect(res.body.holdTtlSeconds).toBe(1800);
    const expiresInMs = new Date(res.body.reservation.expires_at).getTime() - Date.now();
    expect(expiresInMs).toBeGreaterThan(29 * 60_000);
    expect(expiresInMs).toBeLessThanOrEqual(30 * 60_000 + 1000);
    expect(await seatStatus(paidSlotId, seat.id)).toBe('booked'); // held during checkout

    const params = createdSessions[createdSessions.length - 1];
    expect(params.mode).toBe('payment');
    expect(params.line_items[0].price_data.unit_amount).toBe(2500);
    expect(params.line_items[0].price_data.currency).toBe('eur');
    expect(params.metadata.reservation_id).toBe(res.body.reservation.id);
    expect(params.metadata.seat_id).toBe(seat.id);
    expect(params.success_url).toContain('/my-bookings?payment=success&session_id={CHECKOUT_SESSION_ID}');
    expect(params.cancel_url).toContain('/my-bookings?payment=cancelled');
  });

  it('free events skip Stripe and confirm immediately', async () => {
    const sessionsBefore = createdSessions.length;
    const res = await book(freeSeats[0].id);
    expect(res.status).toBe(201);
    expect(res.body.reservation.status).toBe('confirmed');
    expect(res.body.reservation.payment_status).toBe('free');
    expect(res.body.payment.checkoutUrl).toBeUndefined();
    expect(createdSessions.length).toBe(sessionsBefore);
  });

  it('releases the seat hold if Checkout Session creation fails', async () => {
    const seat = nextPaidSeat();
    failNextSession = true;
    const res = await book(seat.id);
    expect(res.status).toBe(502);
    expect(await seatStatus(paidSlotId, seat.id)).toBe('available');
    const retry = await book(seat.id);
    expect(retry.status).toBe(201);
    expect(retry.body.reservation.status).toBe('pending_payment');
  });
});

describe('stripe webhook confirmation', () => {
  it('checkout.session.completed (real signature, paid) confirms + marks paid', async () => {
    const seat = nextPaidSeat();
    const booked = await book(seat.id);
    const reservation = booked.body.reservation;
    const payload = {
      id: 'evt_test_completed_1', type: 'checkout.session.completed',
      data: { object: {
        id: reservation.stripe_checkout_session_id, payment_status: 'paid',
        payment_intent: 'pi_test_fake_1',
        metadata: { reservation_id: reservation.id, seat_id: seat.id },
      } },
    };
    const res = await signedWebhook(payload);
    expect(res.status).toBe(200);
    const after = await myReservation(reservation.id);
    expect(after.status).toBe('confirmed');
    expect(after.payment_status).toBe('paid');
    expect(after.stripe_payment_intent_id).toBe('pi_test_fake_1');
    expect(await seatStatus(paidSlotId, seat.id)).toBe('booked');

    // Duplicate delivery (Stripe retries): 200, no double effects.
    const dup = await signedWebhook(payload);
    expect(dup.status).toBe(200);
    const afterDup = await myReservation(reservation.id);
    expect(afterDup.status).toBe('confirmed');
    expect(afterDup.payment_status).toBe('paid');
  });

  it('does not confirm a completed session that is not paid', async () => {
    const seat = nextPaidSeat();
    const booked = await book(seat.id);
    const reservation = booked.body.reservation;
    const res = await signedWebhook({
      id: 'evt_test_completed_unpaid', type: 'checkout.session.completed',
      data: { object: {
        id: reservation.stripe_checkout_session_id, payment_status: 'unpaid',
        metadata: { reservation_id: reservation.id },
      } },
    });
    expect(res.status).toBe(200);
    expect((await myReservation(reservation.id)).status).toBe('pending_payment');
  });

  it('checkout.session.expired frees the seat so it can be rebooked', async () => {
    const seat = nextPaidSeat();
    const booked = await book(seat.id);
    const reservation = booked.body.reservation;
    const res = await signedWebhook({
      id: 'evt_test_expired_1', type: 'checkout.session.expired',
      data: { object: {
        id: reservation.stripe_checkout_session_id,
        metadata: { reservation_id: reservation.id },
      } },
    });
    expect(res.status).toBe(200);
    const after = await myReservation(reservation.id);
    expect(after.status).toBe('cancelled');
    expect(after.payment_status).toBe('expired');
    expect(await seatStatus(paidSlotId, seat.id)).toBe('available');
    const rebooked = await book(seat.id);
    expect(rebooked.status).toBe(201);
    expect(rebooked.body.reservation.status).toBe('pending_payment');
  });

  it('payment_intent.payment_failed cancels the hold and frees the seat', async () => {
    const seat = nextPaidSeat();
    const booked = await book(seat.id);
    const reservation = booked.body.reservation;
    const res = await signedWebhook({
      id: 'evt_test_pi_failed_1', type: 'payment_intent.payment_failed',
      data: { object: {
        id: 'pi_test_fake_failed',
        metadata: { reservation_id: reservation.id },
      } },
    });
    expect(res.status).toBe(200);
    const after = await myReservation(reservation.id);
    expect(after.status).toBe('cancelled');
    expect(after.payment_status).toBe('failed');
    expect(await seatStatus(paidSlotId, seat.id)).toBe('available');
  });

  it('bad webhook signature -> 400 and no state change', async () => {
    const seat = nextPaidSeat();
    const booked = await book(seat.id);
    const reservation = booked.body.reservation;
    const payload = JSON.stringify({
      id: 'evt_test_forged', type: 'checkout.session.completed',
      data: { object: {
        id: reservation.stripe_checkout_session_id, payment_status: 'paid',
        metadata: { reservation_id: reservation.id },
      } },
    });
    const res = await request(server).post('/api/payments/stripe/webhook')
      .set('Content-Type', 'application/json')
      .set('stripe-signature', 't=1234567890,v1=deadbeefdeadbeef')
      .send(payload);
    expect(res.status).toBe(400);
    expect((await myReservation(reservation.id)).status).toBe('pending_payment');
    expect(await seatStatus(paidSlotId, seat.id)).toBe('booked');
  });

  it('unknown event types are acknowledged with 200', async () => {
    const res = await signedWebhook({
      id: 'evt_test_unknown', type: 'customer.created', data: { object: { id: 'cus_fake' } },
    });
    expect(res.status).toBe(200);
    expect(res.body.received).toBe(true);
  });
});

describe('stripe holds vs the simulated confirm endpoint + hold expiry', () => {
  it('POST /confirm refuses a Stripe pending hold (webhook-only confirmation)', async () => {
    const seat = nextPaidSeat();
    const booked = await book(seat.id);
    const reservation = booked.body.reservation;
    const res = await request(server)
      .post(`/api/reservations/${reservation.id}/confirm`)
      .set('Authorization', `Bearer ${userToken}`).send({});
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('stripe_payment_required');
    const after = await myReservation(reservation.id);
    expect(after.status).toBe('pending_payment'); // NOT marked paid
    expect(after.payment_status).toBe('requires_payment');
    expect(await seatStatus(paidSlotId, seat.id)).toBe('booked');
  });

  it('webhook completed after hold expiry does not resurrect the reservation', async () => {
    const seat = nextPaidSeat();
    const booked = await book(seat.id);
    const reservation = booked.body.reservation;
    // Hold deadline passes with no payment: sweeper cancels + frees seat.
    await db.query('UPDATE reservations SET expires_at = $2 WHERE id = $1',
      [reservation.id, new Date(Date.now() - 1000).toISOString()]);
    const expired = await sweepExpiredHolds();
    expect(expired.map((e: any) => e.reservation.id)).toContain(reservation.id);
    expect(await seatStatus(paidSlotId, seat.id)).toBe('available');

    // A late paid webhook must not resurrect the cancelled reservation.
    const res = await signedWebhook({
      id: 'evt_test_completed_after_expiry', type: 'checkout.session.completed',
      data: { object: {
        id: reservation.stripe_checkout_session_id, payment_status: 'paid',
        payment_intent: 'pi_test_fake_late',
        metadata: { reservation_id: reservation.id, seat_id: seat.id },
      } },
    });
    expect(res.status).toBe(200);
    const after = await myReservation(reservation.id);
    expect(after.status).toBe('cancelled');
    expect(after.payment_status).toBe('expired');
    expect(await seatStatus(paidSlotId, seat.id)).toBe('available');
    const rebooked = await book(seat.id);
    expect(rebooked.status).toBe(201);
    expect(rebooked.body.reservation.status).toBe('pending_payment');
  });
});
