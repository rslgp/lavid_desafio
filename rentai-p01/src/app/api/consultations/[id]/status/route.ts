import { NextRequest, NextResponse } from 'next/server';
import { requireSession } from '@/lib/auth';
import { statusPatchSchema } from '@/lib/validation/schemas';
import { getConsultationDetail, transitionStatus } from '@/lib/repository';
import { ERR, toResponse } from '@/lib/errors';
import { bus } from '@/lib/realtime/event-bus';

export const runtime = 'nodejs';

export async function PATCH(req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const user = await requireSession();
    const body = await req.json();
    const parsed = statusPatchSchema.safeParse(body);
    if (!parsed.success) throw ERR.validation(parsed.error.flatten());

    const detail = getConsultationDetail(params.id, user);
    if (!detail) throw ERR.notFound();

    // Cancellation rules:
    // - Solicitante can cancel only their own, while not terminal.
    // - Especialista assignee can cancel theirs while EM_ANDAMENTO.
    if (parsed.data.status === 'CANCELADA') {
      const owns =
        (user.role === 'SOLICITANTE' && detail.requester.id === user.id) ||
        (user.role === 'ESPECIALISTA' && detail.assignee?.id === user.id);
      if (!owns) throw ERR.forbiddenRole();
    } else {
      throw ERR.conflictStatus('Apenas cancelamento é exposto neste endpoint.');
    }

    try {
      transitionStatus({
        consultationId: params.id,
        to: parsed.data.status,
        actorId: user.id,
        reason: parsed.data.reason,
      });
    } catch (e: any) {
      if (e?.code === 'invalid_transition') throw ERR.conflictStatus();
      throw e;
    }
    bus.publish(detail.requester.id, {
      type: 'consultation.updated',
      consultationId: params.id,
      at: new Date().toISOString(),
    });
    return NextResponse.json({ ok: true });
  } catch (e) {
    return toResponse(e);
  }
}
