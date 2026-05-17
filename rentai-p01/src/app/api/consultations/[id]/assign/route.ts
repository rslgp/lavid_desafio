import { NextRequest, NextResponse } from 'next/server';
import { requireRole } from '@/lib/auth';
import { getConsultationDetail, transitionStatus } from '@/lib/repository';
import { ERR, toResponse } from '@/lib/errors';
import { bus } from '@/lib/realtime/event-bus';

export const runtime = 'nodejs';

// Explicit assignment: ESPECIALISTA takes a PENDENTE consult.
// Idempotent for the same user (returns 200 + current detail if already assigned to them);
// 409 if assigned to a different ESPECIALISTA.
export async function POST(_req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const user = await requireRole('ESPECIALISTA');
    const detail = getConsultationDetail(params.id, user);
    if (!detail) throw ERR.notFound();

    if (detail.assignee?.id === user.id && detail.status === 'EM_ANDAMENTO') {
      return NextResponse.json({ ok: true, alreadyAssigned: true });
    }
    if (detail.assignee && detail.assignee.id !== user.id) {
      throw ERR.conflictStatus('Consulta já atribuída a outro especialista.');
    }
    if (detail.status !== 'PENDENTE') {
      throw ERR.conflictStatus();
    }

    try {
      transitionStatus({
        consultationId: detail.id,
        to: 'EM_ANDAMENTO',
        actorId: user.id,
        assigneeId: user.id,
        reason: 'atribuído pelo especialista',
      });
    } catch (e: any) {
      if (e?.code === 'invalid_transition') throw ERR.conflictStatus();
      throw e;
    }

    bus.publish(detail.requester.id, {
      type: 'consultation.updated',
      consultationId: detail.id,
      at: new Date().toISOString(),
    });
    return NextResponse.json({ ok: true });
  } catch (e) {
    return toResponse(e);
  }
}
