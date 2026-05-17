import { NextRequest, NextResponse } from 'next/server';
import { requireSession } from '@/lib/auth';
import { getConsultationDetail } from '@/lib/repository';
import { ERR, toResponse } from '@/lib/errors';

export const runtime = 'nodejs';

// GET is a safe method (RFC 9110 §9.2.1) — strictly idempotent, no side effects.
// Assignment of an ESPECIALISTA to a PENDENTE consult is an explicit
// action: POST /api/consultations/:id/assign.
export async function GET(_req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const user = await requireSession();
    const detail = getConsultationDetail(params.id, user);
    if (!detail) throw ERR.notFound();
    return NextResponse.json(detail);
  } catch (e) {
    return toResponse(e);
  }
}
