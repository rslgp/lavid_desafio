'use client';
import * as React from 'react';
import { REALTIME_EVENT_TYPES, type RealtimeEvent } from './event-bus';

// Client-side SSE subscriber. EventSource auto-reconnects on transient drops.
// Skips the 'ping' heartbeat events; passes typed events to the handler.
// Listener registration is data-driven so adding a new variant in event-bus
// flows here automatically (one home for "which events exist": event-bus).
export function useRealtime(handler: (event: RealtimeEvent) => void) {
  const ref = React.useRef(handler);
  ref.current = handler;
  React.useEffect(() => {
    const src = new EventSource('/api/events');
    const listeners = REALTIME_EVENT_TYPES.map((type) => {
      const fn = (e: MessageEvent) => {
        try {
          ref.current(JSON.parse(e.data) as RealtimeEvent);
        } catch {
          /* malformed payload — log path is server-side */
        }
      };
      src.addEventListener(type, fn);
      return { type, fn };
    });
    src.onerror = () => {
      // EventSource auto-reconnects on transient drops, but a 401 (e.g.
      // session expired in another tab) sets readyState=CLOSED and would
      // otherwise leave us in a loop of failed reconnects.
      if (src.readyState === EventSource.CLOSED) src.close();
    };
    return () => {
      for (const { type, fn } of listeners) src.removeEventListener(type, fn);
      src.close();
    };
  }, []);
}
