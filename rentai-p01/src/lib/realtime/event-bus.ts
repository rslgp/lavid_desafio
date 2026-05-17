// In-process pub/sub for SSE notifications. Single-instance only — production
// would swap this for Redis pub/sub or a message broker. Subscribers receive
// only events for their userId.
type Listener = (event: RealtimeEvent) => void;

export interface RealtimeEvent {
  type: 'parecer.created' | 'consultation.updated';
  consultationId: string;
  at: string;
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
    if (!set) return;
    for (const fn of set) {
      try {
        fn(event);
      } catch (e) {
        console.error('[event-bus] listener threw', e);
      }
    }
  }
}

declare global {
  // eslint-disable-next-line no-var
  var __rentai_bus: EventBus | undefined;
}
export const bus: EventBus = globalThis.__rentai_bus ?? new EventBus();
if (process.env.NODE_ENV !== 'production') globalThis.__rentai_bus = bus;
