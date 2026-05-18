// In-process pub/sub for SSE notifications. Single-instance only — production
// would swap this for Redis pub/sub or a message broker.
//
// Channel key convention (BB-017):
//   - `<user-uuid>`        — private: events targeting one user (parecer.created
//                            to the requester, /assign confirmation to requester).
//   - `role:<ROLE>`        — pool: events that should fan out to every connected
//                            user of a given role. Used today for
//                            `consultation.updated` on create + /assign so that
//                            ESPECIALISTAs viewing the dashboard see new
//                            PENDENTE consults appear and assigned ones drop
//                            from the pool without manual refresh.
// Helpers below make the convention type-safe at the call sites.
import type { Role, Specialty } from '@/types/domain';

type Listener = (event: RealtimeEvent) => void;

// Discriminated by `type`. Each variant carries exactly the payload the UI
// needs to render a meaningful toast — the publisher knows the cause, so
// the consumer should not have to infer it from a generic "updated".
//
// SOT (UI copy + severity + icon): src/components/realtime/NotificationCenter.tsx.
// Adding a new variant here is a deliberate UX action — the toast catalog
// in that component MUST get a matching entry, or the consumer falls back
// to silent log-and-reload.
export type RealtimeEvent =
  | {
      type: 'consultation.created';
      consultationId: string;
      specialty: Specialty;
      requesterName: string;
      at: string;
    }
  | {
      type: 'consultation.assigned';
      consultationId: string;
      assigneeName: string;
      at: string;
    }
  | {
      type: 'consultation.cancelled';
      consultationId: string;
      actorName: string;
      at: string;
    }
  | {
      type: 'parecer.created';
      consultationId: string;
      authorName: string;
      at: string;
    };

export type RealtimeEventType = RealtimeEvent['type'];

export const REALTIME_EVENT_TYPES: readonly RealtimeEventType[] = [
  'consultation.created',
  'consultation.assigned',
  'consultation.cancelled',
  'parecer.created',
] as const;

export function roleChannel(role: Role): string {
  return `role:${role}`;
}

class EventBus {
  private readonly listeners = new Map<string, Set<Listener>>();

  subscribe(userId: string, fn: Listener): () => void {
    let set = this.listeners.get(userId);
    if (!set) {
      set = new Set();
      this.listeners.set(userId, set);
    }
    set.add(fn);
    return () => {
      set!.delete(fn);
      if (set!.size === 0) this.listeners.delete(userId);
    };
  }

  publish(userId: string, event: RealtimeEvent): void {
    const set = this.listeners.get(userId);
    if (!set || set.size === 0) return;
    // Snapshot before iterating. A listener that unsubscribes itself (e.g.,
    // SSE client disconnects mid-publish) would otherwise mutate the Set
    // we're walking, skipping subsequent listeners.
    const snapshot = Array.from(set);
    for (const fn of snapshot) {
      try {
        fn(event);
      } catch (e) {
        console.error('[event-bus] listener threw', e);
      }
    }
  }

  // Test helper: clear everything. Not exported in the public surface used by
  // the app, but accessible via `bus['reset']()` in scripts/verify.ts.
  reset(): void {
    this.listeners.clear();
  }
}

declare global {
  // eslint-disable-next-line no-var
  var __rentai_bus: EventBus | undefined;
}
export const bus: EventBus = globalThis.__rentai_bus ?? new EventBus();
if (process.env.NODE_ENV !== 'production') globalThis.__rentai_bus = bus;
