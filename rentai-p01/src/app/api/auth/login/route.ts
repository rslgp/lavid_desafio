import { NextRequest, NextResponse } from 'next/server';
import { loginSchema } from '@/lib/validation/schemas';
import { findUserByEmail } from '@/lib/repository';
import { issueSessionCookie, verifyPassword } from '@/lib/auth';
import { ERR, toResponse } from '@/lib/errors';
import { LIMITS, clientKey, rateLimiter } from '@/lib/rate-limit';
import type { Specialty } from '@/types/domain';

export const runtime = 'nodejs';

export async function POST(req: NextRequest) {
  try {
    // CWE-307 — throttle credential checks per source IP BEFORE the bcrypt
    // compare, so an attacker can't both brute-force and pin a CPU.
    if (!rateLimiter.take(`login:${clientKey(req)}`, LIMITS.login)) {
      throw ERR.rateLimited();
    }

    const body = await req.json();
    const parsed = loginSchema.safeParse(body);
    if (!parsed.success) throw ERR.validation(parsed.error.flatten());

    const user = findUserByEmail(parsed.data.email);
    if (!user) throw ERR.invalidCredentials();
    const ok = await verifyPassword(parsed.data.password, user.password_hash);
    if (!ok) throw ERR.invalidCredentials();

    await issueSessionCookie({
      id: user.id,
      email: user.email,
      role: user.role,
      fullName: user.full_name,
      specialties: JSON.parse(user.specialties) as Specialty[],
      isVerified: !!user.is_verified,
    });
    return NextResponse.json({ id: user.id });
  } catch (e) {
    return toResponse(e);
  }
}
