import bcrypt from 'bcryptjs';
import { createHash, randomBytes, randomUUID } from 'crypto';
import jwt from 'jsonwebtoken';
import type { NextFunction, Request, Response } from 'express';
import type { DbPool } from './db';

export interface AuthUser { id: string; email: string; name: string; role: 'user' | 'admin' }
declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express { interface Request { user?: AuthUser } }
}

export interface AuthConfig {
  /** Access-token lifetime in seconds (default 15 minutes). */
  accessTokenTtlSeconds: number;
  /** Refresh-token lifetime in days (default 7). */
  refreshTokenTtlDays: number;
}
export type AuthConfigOverrides = Partial<AuthConfig>;

/** Parse ACCESS_TOKEN_TTL: plain seconds ("900") or a duration ("15m", "1h", "7d"). */
export function parseTtlSeconds(value: string | undefined, fallback: number): number {
  if (!value) return fallback;
  const trimmed = value.trim();
  if (/^\d+$/.test(trimmed)) return Math.max(1, Number(trimmed));
  const match = /^(\d+)\s*(s|m|h|d)$/i.exec(trimmed);
  if (!match) return fallback;
  const mult = { s: 1, m: 60, h: 3600, d: 86400 }[match[2].toLowerCase() as 's' | 'm' | 'h' | 'd'];
  return Math.max(1, Number(match[1]) * mult);
}

export function resolveAuthConfig(
  env: NodeJS.ProcessEnv = process.env,
  overrides: AuthConfigOverrides = {},
): AuthConfig {
  const days = Number(env.REFRESH_TOKEN_TTL_DAYS);
  return {
    accessTokenTtlSeconds:
      overrides.accessTokenTtlSeconds ?? parseTtlSeconds(env.ACCESS_TOKEN_TTL, 15 * 60),
    refreshTokenTtlDays:
      overrides.refreshTokenTtlDays ?? (Number.isFinite(days) && days > 0 ? days : 7),
  };
}

const secret = () => process.env.JWT_SECRET || 'dev-only-change-me';

export const hashPassword = (pw: string) => bcrypt.hash(pw, 10);
export const verifyPassword = (pw: string, hash: string) => bcrypt.compare(pw, hash);

/** Short-lived access JWT (default 15m). Long sessions live in refresh tokens. */
export const signToken = (u: AuthUser, config: AuthConfig = resolveAuthConfig()) =>
  jwt.sign({ sub: u.id, email: u.email, name: u.name, role: u.role }, secret(),
    { expiresIn: config.accessTokenTtlSeconds });

export function requireAuth(req: Request, res: Response, next: NextFunction) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : '';
  if (!token) return res.status(401).json({ error: 'Missing Bearer token' });
  try {
    const p = jwt.verify(token, secret()) as any;
    req.user = { id: p.sub, email: p.email, name: p.name, role: p.role };
    return next();
  } catch (e: any) {
    // Distinguishable code so clients know to refresh (vs. a bogus token).
    if (e?.name === 'TokenExpiredError') {
      return res.status(401).json({ error: 'token_expired', message: 'Access token expired' });
    }
    return res.status(401).json({ error: 'Invalid token' });
  }
}

export function requireAdmin(req: Request, res: Response, next: NextFunction) {
  if (req.user?.role !== 'admin') return res.status(403).json({ error: 'Admin role required' });
  return next();
}

// ---- Rotating, revocable refresh tokens -----------------------------------
// Opaque random tokens; only their SHA-256 hash is stored, so a DB leak does
// not leak usable tokens. Every refresh ROTATES the token within its family;
// presenting an already-rotated/revoked token is treated as theft (reuse
// detection) and revokes the whole family.

export const hashRefreshToken = (token: string) =>
  createHash('sha256').update(token).digest('hex');

export interface TokenPair {
  /** Backward-compatible alias of accessToken (older clients read `token`). */
  token: string;
  accessToken: string;
  refreshToken: string;
  user: AuthUser;
}

type Queryable = Pick<DbPool, 'query'>;

async function insertRefreshToken(
  db: Queryable, userId: string, familyId: string, config: AuthConfig,
): Promise<{ id: string; refreshToken: string }> {
  const refreshToken = randomBytes(48).toString('base64url');
  const expiresAt = new Date(Date.now() + config.refreshTokenTtlDays * 86400_000).toISOString();
  const { rows } = await db.query(
    `INSERT INTO refresh_tokens (user_id, token_hash, family_id, expires_at)
     VALUES ($1,$2,$3,$4) RETURNING id`,
    [userId, hashRefreshToken(refreshToken), familyId, expiresAt]);
  return { id: rows[0].id, refreshToken };
}

function pair(user: AuthUser, refreshToken: string, config: AuthConfig): TokenPair {
  const accessToken = signToken(user, config);
  return { token: accessToken, accessToken, refreshToken, user };
}

/** Issue a fresh access+refresh pair (new family) for login/register. */
export async function issueTokenPair(
  db: DbPool, user: AuthUser, config: AuthConfig,
): Promise<TokenPair> {
  const { refreshToken } = await insertRefreshToken(db, user.id, randomUUID(), config);
  return pair(user, refreshToken, config);
}

export type RotateResult =
  | { ok: true; pair: TokenPair }
  | { ok: false; reason: 'invalid' | 'expired' | 'reuse' };

/**
 * Rotate a refresh token: the presented token is revoked and replaced by a
 * new one in the same family. Reuse of a revoked token revokes the family.
 */
export async function rotateRefreshToken(
  db: DbPool, presented: string, config: AuthConfig,
): Promise<RotateResult> {
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query(
      `SELECT rt.*, u.email, u.name, u.role
       FROM refresh_tokens rt JOIN users u ON u.id = rt.user_id
       WHERE rt.token_hash = $1 FOR UPDATE`,
      [hashRefreshToken(presented)]);
    const row = rows[0];
    if (!row) { await client.query('ROLLBACK'); return { ok: false, reason: 'invalid' }; }

    if (row.revoked_at) {
      // Reuse of an already-rotated/revoked token: assume theft, kill family.
      await client.query(
        `UPDATE refresh_tokens SET revoked_at = now()
         WHERE family_id = $1 AND revoked_at IS NULL`, [row.family_id]);
      await client.query('COMMIT');
      return { ok: false, reason: 'reuse' };
    }
    if (new Date(row.expires_at).getTime() <= Date.now()) {
      await client.query(
        'UPDATE refresh_tokens SET revoked_at = now() WHERE id = $1', [row.id]);
      await client.query('COMMIT');
      return { ok: false, reason: 'expired' };
    }

    const next = await insertRefreshToken(client, row.user_id, row.family_id, config);
    await client.query(
      'UPDATE refresh_tokens SET revoked_at = now(), replaced_by_id = $2 WHERE id = $1',
      [row.id, next.id]);
    await client.query('COMMIT');
    const user: AuthUser = { id: row.user_id, email: row.email, name: row.name, role: row.role };
    return { ok: true, pair: pair(user, next.refreshToken, config) };
  } catch (e) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw e;
  } finally { client.release(); }
}

/**
 * Revoke a refresh token's whole family (logout). Idempotent: unknown tokens
 * are a no-op. Returns true if a known token was presented.
 */
export async function revokeRefreshToken(db: DbPool, presented: string): Promise<boolean> {
  const { rows } = await db.query(
    'SELECT family_id FROM refresh_tokens WHERE token_hash = $1',
    [hashRefreshToken(presented)]);
  if (!rows.length) return false;
  await db.query(
    `UPDATE refresh_tokens SET revoked_at = now()
     WHERE family_id = $1 AND revoked_at IS NULL`, [rows[0].family_id]);
  return true;
}
