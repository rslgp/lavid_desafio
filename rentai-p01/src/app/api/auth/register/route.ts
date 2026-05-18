import { NextRequest, NextResponse } from 'next/server';
import { registerSchema } from '@/lib/validation/schemas';
import { createUser, findUserByEmail } from '@/lib/repository';
import { hashPassword, issueSessionCookie } from '@/lib/auth';
import { ERR, toResponse } from '@/lib/errors';
import { LIMITS, clientKey, rateLimiter } from '@/lib/rate-limit';

export const runtime = 'nodejs';

export async function POST(req: NextRequest) {
  try {
    // CWE-770 — cap signup spam per source IP. bcrypt(12) makes each
    // accepted request expensive (~250ms CPU); a tight bucket protects
    // CPU as well as the user table.
    if (!rateLimiter.take(`register:${clientKey(req)}`, LIMITS.register)) {
      throw ERR.rateLimited();
    }

    const body = await req.json();
    const parsed = registerSchema.safeParse(body);
    if (!parsed.success) throw ERR.validation(parsed.error.flatten());

    if (findUserByEmail(parsed.data.email)) {
      return NextResponse.json(
        { error: 'email_in_use', message: 'E-mail já cadastrado.' },
        { status: 409 },
      );
    }

    const role = parsed.data.role;
    const specialties = role === 'ESPECIALISTA' ? parsed.data.specialties ?? [] : [];

    let id: string;
    try {
      id = createUser({
        email: parsed.data.email,
        passwordHash: await hashPassword(parsed.data.password),
        role,
        fullName: parsed.data.fullName,
        specialties,
      });
    } catch (e: any) {
      // Concurrent register with the same email passes the pre-check and
      // collides on the UNIQUE(email) constraint. Translate to 409 so the
      // client sees the same outcome as the synchronous duplicate branch
      // instead of a generic 500.
      if (typeof e?.code === 'string' && e.code.startsWith('SQLITE_CONSTRAINT')) {
        return NextResponse.json(
          { error: 'email_in_use', message: 'E-mail já cadastrado.' },
          { status: 409 },
        );
      }
      throw e;
    }

    await issueSessionCookie({
      id,
      email: parsed.data.email,
      fullName: parsed.data.fullName,
      role,
      specialties,
      // BB-014 — self-registered users land unverified by default. Seeded
      // ESPECIALISTAs land verified via scripts/seed.ts. Verification flip
      // would be an admin-only path (out of MVP scope; tracked as FUP-8).
      isVerified: false,
    });

    return NextResponse.json({ id }, { status: 201 });
  } catch (e) {
    return toResponse(e);
  }
}
