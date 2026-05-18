import { NextRequest, NextResponse } from 'next/server';
import { requireRole } from '@/lib/auth';
import { getRequesterIdOf, transitionStatus, TransitionError } from '@/lib/repository';
import { ERR, toResponse } from '@/lib/errors';
import { notifyConsultationAssigned } from '@/lib/realtime/notify';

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

    // Notify both sides via the central policy module:
    //   - requester (private): "sua consulta foi aceita" toast
    //   - ESPECIALISTA pool: drop the row from PENDENTE on every connected
    //     specialist (including this user's other tabs).
    const requesterId = getRequesterIdOf(params.id);
    if (requesterId) {
      notifyConsultationAssigned({
        consultationId: params.id,
        requesterId,
        assigneeName: user.fullName,
      });
    }
    return NextResponse.json({ ok: true });
  } catch (e) {
    return toResponse(e);
  }
}
