import { NextRequest, NextResponse } from 'next/server';
import { loginSchema } from '@/lib/validation/schemas';
import { findUserByEmail } from '@/lib/repository';
import { issueSessionCookie, verifyPassword } from '@/lib/auth';
import { ERR, toResponse } from '@/lib/errors';
import type { Specialty } from '@/types/domain';

export const runtime = 'nodejs';

export async function POST(req: NextRequest) {
  try {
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
    });
    return NextResponse.json({ id: user.id });
  } catch (e) {
    return toResponse(e);
  }
}
