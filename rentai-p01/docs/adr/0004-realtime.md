# ADR-0004 — Realtime via Server-Sent Events (SSE)

- **Status**: Accepted
- **Date**: 2026-05-17

## Context
PDF §2.6: ao registrar um parecer, o Solicitante deve ser notificado sem reload, e o
status muda automaticamente para Concluída. O backend é Next.js single-process.

## Decision
Usar **SSE nativo** (`text/event-stream`) em `GET /api/events` com um event-bus
in-process (`src/lib/realtime/event-bus.ts`). `EventSource` no cliente reconecta
sozinho em quedas transitórias; heartbeat de 15s evita timeout de proxies. Os
eventos publicados são `parecer.created` e `consultation.updated`.

## Consequences
**Positivo**
- Zero dependência extra (socket.io evitado).
- HTTP/1.1 simples → atravessa qualquer reverse proxy razoável.
- API do cliente trivial (`useRealtime(cb)`).

**Negativo**
- Comunicação unidirecional server→client (suficiente para o caso atual).
- O bus in-process não escala para múltiplas réplicas. Para produção, trocar o
  `bus` por Redis pub/sub mantendo a mesma assinatura — interface preservada.

## Alternatives considered
- **socket.io**: bidirecional, mas exige servidor custom no Next.js.
- **Long polling**: aceitável como fallback, mas UX inferior.
