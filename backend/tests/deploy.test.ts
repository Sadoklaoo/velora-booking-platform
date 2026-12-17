import { randomUUID } from 'crypto';
import { DataType, newDb } from 'pg-mem';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp, resolveCorsOrigins } from '../src/app';
import { migrate, type DbPool } from '../src/db';
import { seed } from '../src/seed';

/** Deployment readiness: CORS allowlist (Render + Vercel) and an
 *  idempotent SEED_ON_START so redeploys/restarts never duplicate data. */
function testDb(): DbPool {
  const mem = newDb({ noAstCoverageCheck: true });
  mem.public.registerFunction({
    name: 'gen_random_uuid', returns: DataType.uuid, implementation: () => randomUUID(), impure: true,
  });
  const { Pool } = mem.adapters.createPg();
  return new Pool() as unknown as DbPool;
}

describe('resolveCorsOrigins', () => {
  it('defaults to * when unset, empty, or *', () => {
    expect(resolveCorsOrigins(undefined)).toBe('*');
    expect(resolveCorsOrigins('')).toBe('*');
    expect(resolveCorsOrigins('*')).toBe('*');
  });
  it('parses a comma-separated allowlist, trimming spaces', () => {
    expect(resolveCorsOrigins('https://velora-demo-iota.vercel.app'))
      .toEqual(['https://velora-demo-iota.vercel.app']);
    expect(resolveCorsOrigins('https://a.example, https://b.example'))
      .toEqual(['https://a.example', 'https://b.example']);
  });
});

describe('CORS allowlist in the app', () => {
  let db: DbPool; let server: any;
  beforeAll(async () => {
    db = testDb();
    await migrate(db);
    server = createApp(db, {
      corsOrigin: resolveCorsOrigins('https://velora-demo-iota.vercel.app'),
    }).server;
  });
  afterAll(async () => { await db.end(); });

  it('reflects an allowed origin', async () => {
    const res = await request(server).get('/health')
      .set('Origin', 'https://velora-demo-iota.vercel.app');
    expect(res.status).toBe(200);
    expect(res.headers['access-control-allow-origin'])
      .toBe('https://velora-demo-iota.vercel.app');
  });

  it('does not reflect a disallowed origin', async () => {
    const res = await request(server).get('/health')
      .set('Origin', 'https://evil.example');
    expect(res.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('answers preflight for the allowed origin', async () => {
    const res = await request(server).options('/api/events')
      .set('Origin', 'https://velora-demo-iota.vercel.app')
      .set('Access-Control-Request-Method', 'GET');
    expect(res.headers['access-control-allow-origin'])
      .toBe('https://velora-demo-iota.vercel.app');
  });
});

describe('seed idempotency (SEED_ON_START on every boot)', () => {
  it('seeding twice creates demo accounts/events exactly once', async () => {
    const db = testDb();
    await seed(db);
    await seed(db); // simulated redeploy/restart
    const users = await db.query('SELECT email FROM users ORDER BY email');
    expect(users.rows.map((r: any) => r.email))
      .toEqual(['admin@example.com', 'demo@example.com']);
    const events = await db.query('SELECT COUNT(*)::int AS n FROM events');
    expect(events.rows[0].n).toBe(3);
    const seats = await db.query('SELECT COUNT(*)::int AS n FROM seats');
    expect(seats.rows[0].n).toBe(150);
    await db.end();
  });
});
