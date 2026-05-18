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
import type { Role } from '@/types/domain';

type Listener = (event: RealtimeEvent) => void;

export interface RealtimeEvent {
  type: 'parecer.created' | 'consultation.updated';
  consultationId: string;
  at: string;
}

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
