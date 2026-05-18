// JWT in httpOnly cookie. Uses `jose` so the same module works in
// edge middleware and node runtime. bcryptjs (pure JS) for the hash.
import { cookies } from 'next/headers';
import { SignJWT, jwtVerify } from 'jose';
import bcrypt from 'bcryptjs';
import { db } from './db';
import { ERR } from './errors';
import type { Role, SessionUser, Specialty } from '@/types/domain';

const COOKIE_NAME = process.env.COOKIE_NAME || 'rentai_session';
// JWT_SECRET must be provided in production; the dev fallback would let
// anyone with the public source forge sessions and validation sidecars.
// Fail closed at module load so a misconfigured deploy can't silently
// run on the dev secret — but NOT during `next build`, which imports
// every route module under NODE_ENV=production with no .env loaded
// (Vercel-style; the secret arrives at runtime via the platform).
// NEXT_PHASE='phase-production-build' is set by Next during build only.
const RAW_SECRET = process.env.JWT_SECRET;
const IS_BUILD_PHASE = process.env.NEXT_PHASE === 'phase-production-build';
if (
  !RAW_SECRET &&
  process.env.NODE_ENV === 'production' &&
  !IS_BUILD_PHASE
) {
  throw new Error('JWT_SECRET is required in production.');
}
const SECRET = new TextEncoder().encode(
  RAW_SECRET || 'dev-secret-change-me-min-32-characters-long',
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
      .prepare('SELECT id, email, role, full_name, specialties, is_verified FROM users WHERE id = ?')
      .get(p.sub) as
      | { id: string; email: string; role: Role; full_name: string; specialties: string; is_verified: number }
      | undefined;
    if (!row) return null;
    return {
      id: row.id,
      email: row.email,
      role: row.role,
      fullName: row.full_name,
      specialties: parseSpecialties(row.specialties),
      isVerified: !!row.is_verified,
    };
  } catch {
    return null;
  }
}

// Tolerant parser: if a row was hand-edited or upgraded from an older schema,
// surface an empty array instead of crashing the whole request handler.
function parseSpecialties(raw: string): Specialty[] {
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((x): x is Specialty => typeof x === 'string');
  } catch {
    return [];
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
