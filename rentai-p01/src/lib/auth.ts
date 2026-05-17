// JWT in httpOnly cookie. Uses `jose` so the same module works in
// edge middleware and node runtime. bcryptjs (pure JS) for the hash.
import { cookies } from 'next/headers';
import { SignJWT, jwtVerify } from 'jose';
import bcrypt from 'bcryptjs';
import { db } from './db';
import { ERR } from './errors';
import type { Role, SessionUser, Specialty } from '@/types/domain';

const COOKIE_NAME = process.env.COOKIE_NAME || 'rentai_session';
const SECRET = new TextEncoder().encode(
  process.env.JWT_SECRET || 'dev-secret-change-me-min-32-characters-long',
);
const TTL = process.env.JWT_TTL || '8h';

interface JwtPayload {
  sub: string;
  email: string;
  role: Role;
  name: string;
}

export async function hashPassword(plain: string): Promise<string> {
  return bcrypt.hash(plain, 12);
}

export async function verifyPassword(plain: string, hash: string): Promise<boolean> {
  return bcrypt.compare(plain, hash);
}

export async function issueSessionCookie(user: SessionUser): Promise<void> {
  const token = await new SignJWT({ email: user.email, role: user.role, name: user.fullName })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(user.id)
    .setIssuedAt()
    .setExpirationTime(TTL)
    .sign(SECRET);

  cookies().set(COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.COOKIE_SECURE === 'true',
    path: '/',
    maxAge: 60 * 60 * 8,
  });
}

export function clearSessionCookie(): void {
  cookies().set(COOKIE_NAME, '', { httpOnly: true, path: '/', maxAge: 0 });
}

export async function getSessionUser(): Promise<SessionUser | null> {
  const raw = cookies().get(COOKIE_NAME)?.value;
  if (!raw) return null;
  try {
    const { payload } = await jwtVerify(raw, SECRET);
    const p = payload as unknown as JwtPayload;
    const row = db
      .prepare('SELECT id, email, role, full_name, specialties FROM users WHERE id = ?')
      .get(p.sub) as
      | { id: string; email: string; role: Role; full_name: string; specialties: string }
      | undefined;
    if (!row) return null;
    return {
      id: row.id,
      email: row.email,
      role: row.role,
      fullName: row.full_name,
      specialties: JSON.parse(row.specialties) as Specialty[],
    };
  } catch {
    return null;
  }
}

export async function requireSession(): Promise<SessionUser> {
  const u = await getSessionUser();
  if (!u) throw ERR.unauthenticated();
  return u;
}

export async function requireRole(role: Role): Promise<SessionUser> {
  const u = await requireSession();
  if (u.role !== role) throw ERR.forbiddenRole();
  return u;
}
