import { NextRequest, NextResponse } from 'next/server';
import { requireRole } from '@/lib/auth';
import { parecerSchema } from '@/lib/validation/schemas';
import { createParecerAndClose, getRequesterIdOf } from '@/lib/repository';
import { ERR, toResponse } from '@/lib/errors';
import { bus } from '@/lib/realtime/event-bus';

export const runtime = 'nodejs';

export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const user = await requireRole('ESPECIALISTA');
    const body = await req.json();
    const parsed = parecerSchema.safeParse(body);
    if (!parsed.success) throw ERR.validation(parsed.error.flatten());

    let parecerId: string;
    try {
      ({ parecerId } = createParecerAndClose({
        consultationId: params.id,
        authorId: user.id,
        content: parsed.data.content,
      }));
    } catch (e: any) {
      if (e?.code === 'not_assignee') throw ERR.notAssignee();
      if (e?.code === 'invalid_transition') throw ERR.conflictStatus();
      throw e;
    }

    const requesterId = getRequesterIdOf(params.id);
    if (requesterId) {
      bus.publish(requesterId, {
        type: 'parecer.created',
        consultationId: params.id,
        at: new Date().toISOString(),
      });
    }
    return NextResponse.json({ id: parecerId }, { status: 201 });
  } catch (e) {
    return toResponse(e);
  }
}
