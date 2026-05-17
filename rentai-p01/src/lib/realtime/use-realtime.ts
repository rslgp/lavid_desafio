'use client';
import * as React from 'react';
import type { RealtimeEvent } from './event-bus';

// Client-side SSE subscriber. EventSource auto-reconnects on transient drops.
// Skips the 'ping' heartbeat events; passes real events to the handler.
export function useRealtime(handler: (event: RealtimeEvent) => void) {
  const ref = React.useRef(handler);
  ref.current = handler;
  React.useEffect(() => {
    const src = new EventSource('/api/events');
    const onParecer = (e: MessageEvent) => {
      try { ref.current(JSON.parse(e.data)); } catch { /* ignore */ }
    };
    const onUpdated = (e: MessageEvent) => {
      try { ref.current(JSON.parse(e.data)); } catch { /* ignore */ }
    };
    src.addEventListener('parecer.created', onParecer);
    src.addEventListener('consultation.updated', onUpdated);
    src.onerror = () => { /* EventSource will retry automatically */ };
    return () => {
      src.removeEventListener('parecer.created', onParecer);
      src.removeEventListener('consultation.updated', onUpdated);
      src.close();
    };
  }, []);
}
