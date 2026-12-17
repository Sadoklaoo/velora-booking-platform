import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import type { NextFunction, Request, Response } from 'express';

export interface AuthUser { id: string; email: string; name: string; role: 'user' | 'admin' }
declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express { interface Request { user?: AuthUser } }
}

const secret = () => process.env.JWT_SECRET || 'dev-only-change-me';

export const hashPassword = (pw: string) => bcrypt.hash(pw, 10);
export const verifyPassword = (pw: string, hash: string) => bcrypt.compare(pw, hash);
export const signToken = (u: AuthUser) =>
  jwt.sign({ sub: u.id, email: u.email, name: u.name, role: u.role }, secret(), { expiresIn: '7d' });

export function requireAuth(req: Request, res: Response, next: NextFunction) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : '';
  if (!token) return res.status(401).json({ error: 'Missing Bearer token' });
  try {
    const p = jwt.verify(token, secret()) as any;
    req.user = { id: p.sub, email: p.email, name: p.name, role: p.role };
    return next();
  } catch {
    return res.status(401).json({ error: 'Invalid or expired token' });
  }
}

export function requireAdmin(req: Request, res: Response, next: NextFunction) {
  if (req.user?.role !== 'admin') return res.status(403).json({ error: 'Admin role required' });
  return next();
}
