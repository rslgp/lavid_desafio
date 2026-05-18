import { NextRequest, NextResponse } from 'next/server';
import { requireSession } from '@/lib/auth';
import { statusPatchSchema } from '@/lib/validation/schemas';
import {
  getConsultationDetail,
  transitionStatus,
  TransitionError,
} from '@/lib/repository';
import { ERR, toResponse } from '@/lib/errors';
import { notifyConsultationCancelled } from '@/lib/realtime/notify';

export const runtime = 'nodejs';

export async function PATCH(req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const user = await requireSession();
    const body = await req.json();
    const parsed = statusPatchSchema.safeParse(body);
    if (!parsed.success) throw ERR.validation(parsed.error.flatten());

    // Only cancellation is exposed here. Other transitions are side-effects
    // of /assign and /pareceres so the caller can't bypass their guards.
    if (parsed.data.status !== 'CANCELADA') {
      throw ERR.conflictStatus('Apenas cancelamento é exposto neste endpoint.');
    }

    // Ownership check uses a snapshot read; the *actual* transition runs
    // under transactionStatus(...).immediate() so a concurrent change can't
    // sneak past us. The expectedAssigneeId guard re-checks ownership inside
    // the transaction for ESPECIALISTA-driven cancellations.
    const detail = getConsultationDetail(params.id, user);
    if (!detail) throw ERR.notFound();
    const ownsAsSolic = user.role === 'SOLICITANTE' && detail.requester.id === user.id;
    const ownsAsEsp = user.role === 'ESPECIALISTA' && detail.assignee?.id === user.id;
    if (!ownsAsSolic && !ownsAsEsp) throw ERR.forbiddenRole();

    try {
      transitionStatus({
        consultationId: params.id,
        to: 'CANCELADA',
        actorId: user.id,
        reason: parsed.data.reason,
        // For ESPECIALISTA, re-assert assignee inside the tx (defense in depth).
        ...(ownsAsEsp ? { expectedAssigneeId: user.id } : {}),
      });
    } catch (e) {
      if (e instanceof TransitionError) {
        if (e.code === 'not_found') throw ERR.notFound();
        if (e.code === 'already_assigned') throw ERR.forbiddenRole();
        throw ERR.conflictStatus();
      }
      throw e;
    }
    // Fan out via the central policy module. Both parties (private) +
    // ESPECIALISTA pool so an unassigned PENDENTE row drops off everyone.
    notifyConsultationCancelled({
      consultationId: params.id,
      requesterId: detail.requester.id,
      assigneeId: detail.assignee?.id ?? null,
      actorName: user.fullName,
    });
    return NextResponse.json({ ok: true });
  } catch (e) {
    return toResponse(e);
  }
}
