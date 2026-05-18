import { NextRequest, NextResponse } from 'next/server';
import { requireRole } from '@/lib/auth';
import { getConsultationDetail, getRequesterIdOf, transitionStatus, TransitionError } from '@/lib/repository';
import { ERR, toResponse } from '@/lib/errors';
import { bus, roleChannel } from '@/lib/realtime/event-bus';

export const runtime = 'nodejs';

// Explicit assignment: ESPECIALISTA takes a PENDENTE consult.
// Idempotent for the same user; 409 if already assigned to a different one.
// All preconditions are checked inside the same atomic transaction as the
// UPDATE — no TOCTOU window between "looks PENDENTE" and "becomes EM_ANDAMENTO".
export async function POST(_req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const user = await requireRole('ESPECIALISTA');

    try {
      transitionStatus({
        consultationId: params.id,
        to: 'EM_ANDAMENTO',
        actorId: user.id,
        assigneeId: user.id,
        reason: 'atribuído pelo especialista',
        expectedFromStatus: 'PENDENTE',
        expectedAssigneeId: 'none',
      });
    } catch (e) {
      if (e instanceof TransitionError) {
        if (e.code === 'not_found') throw ERR.notFound();
        // Idempotency: if the SAME user has already taken it, return success.
        if (
          e.code === 'expected_status_mismatch' &&
          e.current === 'EM_ANDAMENTO' &&
          e.currentAssigneeId === user.id
        ) {
          return NextResponse.json({ ok: true, alreadyAssigned: true });
        }
        if (e.code === 'already_assigned') {
          throw ERR.conflictStatus('Consulta já atribuída a outro especialista.');
        }
        throw ERR.conflictStatus();
      }
      throw e;
    }

    // Notify the requester. getRequesterIdOf is cheap and avoids loading the
    // full detail just for one id.
    const requesterId = getRequesterIdOf(params.id);
    const at = new Date().toISOString();
    if (requesterId) {
      bus.publish(requesterId, {
        type: 'consultation.updated',
        consultationId: params.id,
        at,
      });
    }
    // BB-017 — fan out to the ESPECIALISTA pool so other connected
    // specialists see this consult leave the PENDENTE pool (BB-001
    // visibility scoping kicks in on their next load() and the row
    // disappears from their dashboard list). Includes the acting
    // ESPECIALISTA so their own dashboard list updates if they have
    // it open in another tab.
    bus.publish(roleChannel('ESPECIALISTA'), {
      type: 'consultation.updated',
      consultationId: params.id,
      at,
    });
    return NextResponse.json({ ok: true });
  } catch (e) {
    return toResponse(e);
  }
}
