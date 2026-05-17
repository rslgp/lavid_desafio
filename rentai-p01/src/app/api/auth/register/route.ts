import { NextRequest, NextResponse } from 'next/server';
import { registerSchema } from '@/lib/validation/schemas';
import { createUser, findUserByEmail } from '@/lib/repository';
import { hashPassword, issueSessionCookie } from '@/lib/auth';
import { ERR, toResponse } from '@/lib/errors';

export const runtime = 'nodejs';

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const parsed = registerSchema.safeParse(body);
    if (!parsed.success) throw ERR.validation(parsed.error.flatten());

    if (findUserByEmail(parsed.data.email)) {
      return NextResponse.json(
        { error: 'email_in_use', message: 'E-mail já cadastrado.' },
        { status: 409 },
      );
    }

    const id = createUser({
      email: parsed.data.email,
      passwordHash: await hashPassword(parsed.data.password),
      role: 'SOLICITANTE',
      fullName: parsed.data.fullName,
      specialties: [],
    });

    await issueSessionCookie({
      id,
      email: parsed.data.email,
      fullName: parsed.data.fullName,
      role: 'SOLICITANTE',
      specialties: [],
    });

    return NextResponse.json({ id }, { status: 201 });
  } catch (e) {
    return toResponse(e);
  }
}
