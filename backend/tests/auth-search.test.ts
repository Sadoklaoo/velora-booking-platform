import { randomUUID } from 'crypto';
import { DataType, newDb } from 'pg-mem';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { hashRefreshToken, signToken } from '../src/auth';
import { migrate, type DbPool } from '../src/db';
import { seed } from '../src/seed';

/** Refresh tokens, rate limiting, and events pagination/search. */
function testDb(): DbPool {
  const mem = newDb({ noAstCoverageCheck: true });
  mem.public.registerFunction({
    name: 'gen_random_uuid', returns: DataType.uuid, implementation: () => randomUUID(), impure: true,
  });
  const { Pool } = mem.adapters.createPg();
  return new Pool() as unknown as DbPool;
}

let db: DbPool; let server: any;

beforeAll(async () => {
  db = testDb();
  await migrate(db);
  await seed(db); // 3 Budapest events: 2500 / 0 / 4500 cents
  // 12 more events in Vienna so pagination has something to page through.
  const venue = (await db.query(
    "INSERT INTO venues (name, city, address) VALUES ('Vienna Hall','Vienna','Ring 1') RETURNING id")).rows[0];
  for (let i = 1; i <= 12; i++) {
    await db.query(
      'INSERT INTO events (venue_id, title, description, starts_at, price_cents) VALUES ($1,$2,$3,$4,$5)',
      [venue.id, `Vienna Session ${String(i).padStart(2, '0')}`, 'Chamber music series',
       new Date(Date.now() + (30 + i) * 86400_000).toISOString(), i * 1000]);
  }
  server = createApp(db).server;
  await new Promise<void>((r) => server.listen(0, r));
});
afterAll(async () => { await new Promise<void>((r) => server.close(() => r())); await db.end(); });

const login = () => request(server).post('/api/auth/login')
  .send({ email: 'demo@example.com', password: 'Demo123!' });

describe('refresh tokens', () => {
  it('login and register return an access + refresh pair (token alias kept)', async () => {
    const res = await login();
    expect(res.status).toBe(200);
    expect(res.body.accessToken).toBeTruthy();
    expect(res.body.token).toBe(res.body.accessToken);
    expect(res.body.refreshToken).toBeTruthy();
    expect(res.body.user.email).toBe('demo@example.com');
    // Only the hash is stored, never the usable token.
    const stored = await db.query(
      'SELECT token_hash FROM refresh_tokens WHERE token_hash = $1',
      [hashRefreshToken(res.body.refreshToken)]);
    expect(stored.rows.length).toBe(1);
    expect(stored.rows[0].token_hash).not.toBe(res.body.refreshToken);

    const reg = await request(server).post('/api/auth/register')
      .send({ email: 'refresh@example.com', password: 'Password1', name: 'Refresh User' });
    expect(reg.status).toBe(201);
    expect(reg.body.refreshToken).toBeTruthy();
  });

  it('refresh rotates; reusing the old token revokes the whole family', async () => {
    const first = (await login()).body;
    const rotated = await request(server).post('/api/auth/refresh')
      .send({ refreshToken: first.refreshToken });
    expect(rotated.status).toBe(200);
    expect(rotated.body.refreshToken).toBeTruthy();
    expect(rotated.body.refreshToken).not.toBe(first.refreshToken);
    expect(rotated.body.accessToken).toBeTruthy();

    // Reuse of the already-rotated token = theft signal.
    const reuse = await request(server).post('/api/auth/refresh')
      .send({ refreshToken: first.refreshToken });
    expect(reuse.status).toBe(401);
    // ...and the legitimately rotated token is dead too (family revoked).
    const after = await request(server).post('/api/auth/refresh')
      .send({ refreshToken: rotated.body.refreshToken });
    expect(after.status).toBe(401);
  });

  it('logout revokes the session and is idempotent', async () => {
    const session = (await login()).body;
    const out = await request(server).post('/api/auth/logout')
      .send({ refreshToken: session.refreshToken });
    expect(out.status).toBe(200);
    const after = await request(server).post('/api/auth/refresh')
      .send({ refreshToken: session.refreshToken });
    expect(after.status).toBe(401);
    // Unknown / missing tokens still log out cleanly.
    expect((await request(server).post('/api/auth/logout')
      .send({ refreshToken: 'not-a-real-token' })).status).toBe(200);
    expect((await request(server).post('/api/auth/logout').send({})).status).toBe(200);
  });

  it('expired or unknown refresh tokens get 401', async () => {
    const session = (await login()).body;
    await db.query(
      "UPDATE refresh_tokens SET expires_at = now() - interval '1 day' WHERE token_hash = $1",
      [hashRefreshToken(session.refreshToken)]);
    const expired = await request(server).post('/api/auth/refresh')
      .send({ refreshToken: session.refreshToken });
    expect(expired.status).toBe(401);
    expect(expired.body.error).toBe('refresh_token_expired');
    const unknown = await request(server).post('/api/auth/refresh')
      .send({ refreshToken: 'never-issued' });
    expect(unknown.status).toBe(401);
  });

  it('expired access token is distinguishable (token_expired)', async () => {
    const user = (await login()).body.user;
    const expiredAccess = signToken(user, { accessTokenTtlSeconds: -10, refreshTokenTtlDays: 7 });
    const res = await request(server).get('/api/auth/me')
      .set('Authorization', `Bearer ${expiredAccess}`);
    expect(res.status).toBe(401);
    expect(res.body.error).toBe('token_expired');
  });
});

describe('rate limiting', () => {
  it('auth routes return 429 after the configured max; health + webhook exempt', async () => {
    const limitedDb = testDb();
    await migrate(limitedDb);
    await seed(limitedDb);
    const limited = createApp(limitedDb, { rateLimit: { authMax: 3, max: 1000 } }).server;
    await new Promise<void>((r) => limited.listen(0, r));
    try {
      let last: any;
      for (let i = 0; i < 4; i++) {
        last = await request(limited).post('/api/auth/login')
          .send({ email: 'demo@example.com', password: 'wrong-password' });
      }
      expect(last.status).toBe(429);
      expect(last.body.error).toMatch(/too many requests/i);
      expect(last.headers['ratelimit-limit'] ?? last.headers['ratelimit']).toBeTruthy();

      for (let i = 0; i < 10; i++) {
        expect((await request(limited).get('/health')).status).toBe(200);
        // Simulated provider: webhook is unconfigured (500) but never 429.
        expect((await request(limited).post('/api/payments/stripe/webhook')
          .send({})).status).not.toBe(429);
      }
    } finally {
      await new Promise<void>((r) => limited.close(() => r()));
      await limitedDb.end();
    }
  });
});

describe('events pagination + search', () => {
  it('paginates with totals (default limit 12)', async () => {
    const page1 = await request(server).get('/api/events');
    expect(page1.status).toBe(200);
    expect(page1.body.events.length).toBe(12);
    expect(page1.body.pagination).toEqual({
      page: 1, limit: 12, total: 15, totalPages: 2, hasNext: true, hasPrev: false,
    });
    expect(page1.body.events[0].venue_name).toBeTruthy();
    expect(page1.body.events[0].venue_city).toBeTruthy();

    const page2 = await request(server).get('/api/events?page=2&limit=12');
    expect(page2.body.events.length).toBe(3);
    expect(page2.body.pagination.hasNext).toBe(false);
    expect(page2.body.pagination.hasPrev).toBe(true);

    const small = await request(server).get('/api/events?page=3&limit=5');
    expect(small.body.events.length).toBe(5);
    expect(small.body.pagination.totalPages).toBe(3);
  });

  it('searches title and venue, case-insensitively, wildcards escaped', async () => {
    const jazz = await request(server).get('/api/events?q=jazz');
    expect(jazz.body.pagination.total).toBe(1);
    expect(jazz.body.events[0].title).toMatch(/Jazz/);
    const venue = await request(server).get('/api/events?q=RIVERSIDE');
    expect(venue.body.pagination.total).toBe(1);
    expect(venue.body.events[0].venue_name).toBe('Riverside Theatre');
    // A literal % must not act as a wildcard matching everything.
    const pct = await request(server).get('/api/events?q=%25');
    expect(pct.body.pagination.total).toBe(0);
    expect(pct.body.events).toEqual([]);
    expect(pct.body.pagination.totalPages).toBe(0);
  });

  it('filters by city and sorts by price', async () => {
    const vienna = await request(server).get('/api/events?city=vienna&limit=50');
    expect(vienna.body.pagination.total).toBe(12);
    expect(vienna.body.events.every((e: any) => e.venue_city === 'Vienna')).toBe(true);
    const budapest = await request(server).get('/api/events?city=Budapest');
    expect(budapest.body.pagination.total).toBe(3);

    const cheap = await request(server).get('/api/events?sort=price_asc');
    expect(cheap.body.events[0].price_cents).toBe(0);
    const pricey = await request(server).get('/api/events?sort=price_desc');
    expect(pricey.body.events[0].price_cents).toBe(12000);
    const latest = await request(server).get('/api/events?sort=starts_at_desc&limit=1');
    expect(latest.body.events[0].title).toBe('Vienna Session 12');
  });

  it('rejects invalid pagination/sort params with 400', async () => {
    for (const path of [
      '/api/events?limit=51', '/api/events?limit=0', '/api/events?page=0',
      '/api/events?limit=abc', '/api/events?page=-1', '/api/events?sort=nope',
    ]) {
      expect((await request(server).get(path)).status, path).toBe(400);
    }
  });
});
