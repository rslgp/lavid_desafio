# ADR-0001 — Stack Next.js (App Router) + better-sqlite3 + MUI

- **Status**: Accepted
- **Date**: 2026-05-17

## Context
O desafio P01 da LAVID/ReNTAI exige um módulo fullstack entregue em prazo curto,
com fidelidade ao README pedido e justificativa explícita das escolhas. A entrega
deve subir "do zero" com instrução clara, sem dependências pesadas.

## Decision
Adotar **Next.js 14 (App Router) em TypeScript** como aplicação única — server e
client convivem no mesmo deploy via Route Handlers em `app/api/*`. Persistência em
**better-sqlite3** (síncrono, arquivo único em `./data/rentai.db`, migração
auto-aplicada no boot). UI com **Material UI (MUI v5)** + tema custom. Realtime via
**SSE nativo** (sem socket.io, mantendo um único processo).

## Consequences
**Positivo**
- Um único binário (`next start`) atende SSR + API + SSE → boot do zero em um comando.
- TypeScript end-to-end → tipos compartilhados entre handlers e páginas via `@/types`.
- MUI cobre acessibilidade AA por padrão (foco, labels, ARIA) sem CSS custom.
- better-sqlite3 dispensa containers extras; o "ambiente do zero" cabe em `pnpm i && pnpm dev`.

**Negativo**
- Não escala horizontalmente sem trocar o event-bus por Redis pub/sub (registrado em open_questions).
- SQLite single-writer pode virar gargalo > 50 req/s de escrita (aceitável p/ MVP).
- SSE requer Node runtime no Next (`export const runtime = 'nodejs'`).

## Alternatives considered
- **NestJS + Postgres + Next**: poder de fogo maior, mas overhead de dois apps + container DB para um MVP de prazo curto.
- **Django + React**: força stack dupla (Py+TS), atrito de tipos compartilhados.
- **PostgreSQL via Prisma**: ótimo para produção; tradeoff de exigir Docker no setup foi
  considerado desproporcional ao escopo. Caminho de migração é direto (Prisma adapter).
