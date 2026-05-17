import { NextRequest, NextResponse } from 'next/server';
import { requireSession } from '@/lib/auth';
import { statusPatchSchema } from '@/lib/validation/schemas';
import {
  getConsultationDetail,
  getRequesterIdOf,
  transitionStatus,
  TransitionError,
} from '@/lib/repository';
import { ERR, toResponse } from '@/lib/errors';
import { bus } from '@/lib/realtime/event-bus';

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
    // Fan out the update to BOTH sides of the consult. The previous version
    // only notified the requester, so when a SOLICITANTE cancelled an
    // EM_ANDAMENTO consult, the assigned ESPECIALISTA kept seeing it as
    // active until they refreshed — and the parecer they were drafting
    // would silently 409 on submit. Notifying the actor is a no-op the
    // bus tolerates if they're not subscribed.
    const requesterId = getRequesterIdOf(params.id);
    const recipients = new Set<string>();
    if (requesterId) recipients.add(requesterId);
    if (detail.assignee?.id) recipients.add(detail.assignee.id);
    const now = new Date().toISOString();
    for (const uid of recipients) {
      bus.publish(uid, {
        type: 'consultation.updated',
        consultationId: params.id,
        at: now,
      });
    }
    return NextResponse.json({ ok: true });
  } catch (e) {
    return toResponse(e);
  }
}
