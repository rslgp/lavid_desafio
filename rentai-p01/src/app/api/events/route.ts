// Server-Sent Events stream for the current session user.
// Replaces socket.io to keep the Next.js single-server deployment story.
import { getSessionUser } from '@/lib/auth';
import { bus, type RealtimeEvent } from '@/lib/realtime/event-bus';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  const user = await getSessionUser();
  if (!user) return new Response('unauthenticated', { status: 401 });

  const encoder = new TextEncoder();
  // Cleanup hooks shared between start() and cancel(). Hoisted so both
  // sides see the same closures — the previous version attached onClose
  // to `controller` and looked for it on `this` inside cancel(), leaking
  // intervals and bus subscriptions across reconnects.
  let unsubscribe: (() => void) | null = null;
  let heartbeat: NodeJS.Timeout | null = null;
  let closed = false;

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const send = (event: RealtimeEvent | { type: 'ping' }) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(`event: ${event.type}\n`));
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));
        } catch {
          // Controller already closed (client gone) — fall through to cleanup.
          closed = true;
          if (heartbeat) clearInterval(heartbeat);
          unsubscribe?.();
        }
      };
      send({ type: 'ping' });
      unsubscribe = bus.subscribe(user.id, (ev) => send(ev));
      heartbeat = setInterval(() => send({ type: 'ping' }), 15000);
    },
    cancel() {
      closed = true;
      if (heartbeat) clearInterval(heartbeat);
      unsubscribe?.();
    },
  });

  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    },
  });
}
