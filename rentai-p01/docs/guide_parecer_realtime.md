# Guia — Parecer atômico + Notificação em tempo real (DESAFIO §2.5 + §2.6)

> Hands-on, copiar-e-colar. Cobre o ciclo completo `/assign → /pareceres`,
> o transporte SSE (`/api/events`) e a UI reativa. Mapeia para os 9 cenários
> em [`docs/bdd/parecer-and-realtime.feature`](bdd/parecer-and-realtime.feature)
> e o contrato em [`parecer-and-realtime.contract.yaml`](bdd/parecer-and-realtime.contract.yaml).

Sumário:

1. [Por que SSE e não WebSocket/socket.io](#1-por-que-sse-e-não-websocketsocketio)
2. [Fluxo end-to-end visualizado](#2-fluxo-end-to-end-visualizado)
3. [Smoke test em dois terminais (you = both users)](#3-smoke-test-em-dois-terminais)
4. [Cenário a cenário](#4-cenário-a-cenário)
5. [Auditando uma notificação que não chegou](#5-auditando-uma-notificação-que-não-chegou)
6. [Adicionando um novo tipo de evento](#6-adicionando-um-novo-tipo-de-evento)
7. [Quando trocar SSE por socket.io / WebSocket](#7-quando-trocar-sse-por-socketio--websocket)
8. [Operação em escala — quando promover o EventBus para Redis](#8-operação-em-escala--quando-promover-o-eventbus-para-redis)
9. [Verificação contínua — fitness functions](#9-verificação-contínua--fitness-functions)
10. [Checklist de produção](#10-checklist-de-produção)

---

## 1. Por que SSE e não WebSocket/socket.io

A escolha está em [`docs/adr/0004-realtime.md`](adr/0004-realtime.md). Resumo executivo:

| Critério | SSE (escolhido) | WebSocket / socket.io |
|---|---|---|
| Direção | Unidirecional servidor→cliente | Full-duplex |
| Library | **Zero** (`EventSource` é nativo) | socket.io (~150KB client) ou `ws` server-side |
| Atravessa proxy HTTPS | ✓ (é HTTP) | Depende de upgrade; alguns bloqueiam |
| Auto-reconnect | ✓ nativo no browser | Implementar manualmente (socket.io faz por você) |
| Sticky sessions necessárias | Não (sem state no socket) | Sim para socket.io adapter |
| Custo por conexão | ~1 TCP idle + heartbeat | Idem |
| Quando trocar | Quando precisar de mensagens cliente→servidor (chat ao vivo) | — |

**Nosso caso:** notificações `parecer.created` e `consultation.updated` são exclusivamente servidor→cliente. SSE serve à risca.

> **A interface `EventBus` é o ponto de extensão.** Trocar SSE por socket.io exige reescrever apenas o transporte ([`/api/events/route.ts`](../src/app/api/events/route.ts)) e o hook ([`use-realtime.ts`](../src/lib/realtime/use-realtime.ts)). Rotas, repo, schema não mudam.

---

## 2. Fluxo end-to-end visualizado

```
SOLICITANTE S1                                    ESPECIALISTA E1
  │                                                  │
  ├─ login → cookie httpOnly                         ├─ login → cookie httpOnly
  ├─ visita /dashboard                               ├─ visita /dashboard (vê C como PENDENTE)
  │      └─ GET /api/events ──┐                      ├─ /consultations/C → POST /assign
  │                           │                      │   └─ status: EM_ANDAMENTO
  │           bus.subscribe(S1.id) on server         ├─ submete parecer
  │                           │                      │   └─ POST /pareceres
  │                           │                      │        └─ createParecerAndClose tx:
  │                           │                      │             • INSERT pareceres
  │                           │                      │             • UPDATE status='CONCLUIDA'
  │                           │                      │             • INSERT status_event
  │                           │                      └─── HTTP 201
  │                           │                                  │
  │                           ▼                                  │
  │   bus.publish(S1.id, {type:'parecer.created', ...}) ◀────────┘
  │                           │
  │                  send() escreve no stream
  │                           │
  ▼                           │
EventSource onmessage  ◀──────┘
  │
  ├─ useRealtime handler dispara
  ├─ Snackbar 'Você recebeu um novo parecer.'  (detail page)
  ├─ load() → GET /api/consultations/C
  │      └─ resposta: status='CONCLUIDA', pareceres:[novo]
  ├─ StatusChip → 'Concluída'
  └─ ParecerForm desmonta (canRegisterParecer agora false)
```

Pontos críticos do contrato:

- **Atomicidade (§2.5):** parecer + status + audit_event vivem em uma única `db.transaction(...).immediate()`. Crash entre os três = rollback total. BB-005 garante isso.
- **Notificação (§2.6):** o `bus.publish` roda APÓS o commit, NUNCA dentro da tx. Se a tx falhar, ninguém é notificado de algo que não aconteceu.
- **Per-user routing:** `bus.subscribe(S1.id)` significa que só S1 recebe esse evento; outros usuários conectados ao SSE não veem nada.

---

## 3. Smoke test em dois terminais

Você precisa de **duas sessões cookies** (S1 e E1). Use dois arquivos:

```bash
# Terminal A — login como SOLICITANTE S1
curl -s -c /tmp/s1.txt -X POST http://localhost:3000/api/auth/login \
  -H 'content-type: application/json' \
  -d '{"email":"solic1@aps.local","password":"rentai123"}' | jq .

# Terminal B — login como ESPECIALISTA E1
curl -s -c /tmp/e1.txt -X POST http://localhost:3000/api/auth/login \
  -H 'content-type: application/json' \
  -d '{"email":"esp.cardio@hospital.local","password":"rentai123"}' | jq .
```

Crie uma consulta como S1 (assumindo um sidecar já promovido — veja [`guide_ai_validation.md`](guide_ai_validation.md) para o upload):

```bash
# Terminal A
KEY=$(curl -s -b /tmp/s1.txt -X POST http://localhost:3000/api/uploads/validate \
       -F 'file=@/tmp/laudo-cardio.pdf;type=application/pdf' | jq -r .uploadKey)
CID=$(curl -s -b /tmp/s1.txt -X POST http://localhost:3000/api/consultations \
       -H 'content-type: application/json' \
       -d "{\"patientLabel\":\"M.S.\",\"patientBirthdate\":\"1980-01-01\",\"specialty\":\"CARDIOLOGIA\",\"hypothesis\":\"dor torácica\",\"clinicalHistory\":\"HAS controlada\",\"uploadKey\":\"$KEY\"}" \
       | jq -r .id)
echo "CID=$CID"
```

Abra o stream SSE como S1 (mantenha rodando):

```bash
# Terminal A (FICA RODANDO — não feche)
curl -N -b /tmp/s1.txt http://localhost:3000/api/events
# Saída esperada:
#   event: ping
#   data: {"type":"ping"}
#
# E a cada 15s: outro event: ping
```

Atribua e registre o parecer como E1:

```bash
# Terminal B
curl -s -b /tmp/e1.txt -X POST "http://localhost:3000/api/consultations/$CID/assign" | jq .
# {"ok":true}

curl -s -b /tmp/e1.txt -X POST "http://localhost:3000/api/consultations/$CID/pareceres" \
  -H 'content-type: application/json' \
  -d '{"content":"Hipótese confirmada. Solicito ECG seriado em 24h."}' | jq .
# {"id":"<parecer-uuid>"}
```

**No terminal A**, dentro de milissegundos do POST no terminal B, você verá:

```
event: parecer.created
data: {"type":"parecer.created","consultationId":"<CID>","at":"2026-05-17T13:42:11.412Z"}
```

E no SQLite o estado já está fechado:

```bash
sqlite3 data/rentai.db <<SQL
SELECT status FROM consultations WHERE id='$CID';
-- CONCLUIDA
SELECT from_status, to_status, reason FROM status_events WHERE consultation_id='$CID' ORDER BY at;
-- |PENDENTE|created
-- PENDENTE|EM_ANDAMENTO|atribuído pelo especialista
-- EM_ANDAMENTO|CONCLUIDA|parecer registrado
SQL
```

Se tudo isso aconteceu sem que o terminal A precisasse re-fetch manualmente, **§2.6 está cumprido**.

---

## 4. Cenário a cenário

Cada cenário do [`.feature`](bdd/parecer-and-realtime.feature) com comando e expectativa.

### PR-1 — Atribuição explícita é TOCTOU-safe

```bash
curl -i -b /tmp/e1.txt -X POST "http://localhost:3000/api/consultations/$CID/assign"
# ✅ 200 {"ok":true}
sqlite3 data/rentai.db "SELECT status, assignee_id FROM consultations WHERE id='$CID';"
# ✅ EM_ANDAMENTO | <E1.id>
```

### PR-2 — Atribuição duplicada é idempotente

```bash
curl -i -b /tmp/e1.txt -X POST "http://localhost:3000/api/consultations/$CID/assign"
# ✅ 200 {"ok":true,"alreadyAssigned":true}
```

### PR-3 — Outro Especialista não pode roubar

Logue como `esp.raras@hospital.local` (E2), salve cookie em `/tmp/e2.txt`, então:

```bash
curl -i -b /tmp/e2.txt -X POST "http://localhost:3000/api/consultations/$CID/assign"
# ✅ 409 {"error":"status_transition_invalid","message":"Consulta já atribuída a outro especialista."}
```

### PR-4 — Só o assignee pode escrever parecer

```bash
curl -i -b /tmp/e2.txt -X POST "http://localhost:3000/api/consultations/$CID/pareceres" \
  -H 'content-type: application/json' \
  -d '{"content":"tentativa indevida do E2"}'
# ✅ 403 {"error":"not_assignee","message":"Apenas o especialista responsável pode registrar parecer."}
```

> Nota: após o fix de BB-001, E2 nem consegue **ler** o detalhe de `C` (404). O 403 é defense-in-depth caso E2 obtenha o UUID por outro canal.

### PR-5 — Parecer atômico

Veja [§3](#3-smoke-test-em-dois-terminais) — confirme que `pareceres + status='CONCLUIDA' + status_event` apareceram juntos. Para testar o rollback (não trivial sem stub):

```bash
# Corte a alimentação ao SQLite temporariamente — pode causar locks, NÃO faça em prod
# Alternativa segura: stub o segundo INSERT em createParecerAndClose num branch local
#   e verifique que nem o parecer nem o status_event ficam no DB.
```

### PR-6 — Solicitante recebe notificação SSE sem reload

Já demonstrado em [§3](#3-smoke-test-em-dois-terminais). Para verificar via browser:

1. Abra `/dashboard` como S1 no Chrome.
2. DevTools → Network → filtro `events` → confirme que `/api/events` tem `Type=event-stream` e `Status=200` em pending.
3. Em outra janela, faça login como E1 e registre um parecer numa consulta de S1.
4. Volte ao tab de S1 — a linha da consulta deve mudar de "Em andamento" para "Concluída" sem F5.
5. Abra o detalhe da consulta como S1 — o Snackbar "Você recebeu um novo parecer." aparece automaticamente.

### PR-7 — Eventos roteados por userId

Conecte dois SSE de usuários diferentes:

```bash
# Terminal A — S1
curl -N -b /tmp/s1.txt http://localhost:3000/api/events &
S1_PID=$!

# Terminal B — S2 (outro solicitante)
curl -N -b /tmp/s2.txt http://localhost:3000/api/events &
S2_PID=$!
```

Faça uma ação que publica para S1 (ex.: E1 registra parecer numa consulta de S1). Apenas o stream de S1 deve emitir `event: parecer.created`. O stream de S2 só recebe pings.

### PR-8 — Listener auto-removendo durante publish

Apenas unit-testável. Spec mental: dois `bus.subscribe` para o mesmo `userId`; o primeiro chama o próprio unsubscribe dentro do handler; o segundo ainda deve rodar. Implementado via snapshot `Array.from(set)` antes do loop em [`event-bus.ts`](../src/lib/realtime/event-bus.ts).

### PR-9 — Estados terminais sem transição de saída

```bash
# Tente CANCELAR uma consulta CONCLUIDA
curl -i -b /tmp/s1.txt -X PATCH "http://localhost:3000/api/consultations/$CID/status" \
  -H 'content-type: application/json' \
  -d '{"status":"CANCELADA"}'
# ✅ 409 status_transition_invalid (canTransition('CONCLUIDA', 'CANCELADA') = false)
```

---

## 5. Auditando uma notificação que não chegou

Sintoma: SOLICITANTE não vê o toast / linha não atualiza.

| Verificar | Como | Causa provável |
|---|---|---|
| SSE conectou? | DevTools Network → `events` deve ter `Type=event-stream`, `Status=200`, pending | Cookie expirou (401), CSP bloqueando, proxy fechando |
| `event: ping` aparece a cada ~15s? | Olhar o stream cru via `curl -N` | Proxy fazendo buffering — adicionar `X-Accel-Buffering: no` (já está em `/api/events`) |
| Evento `parecer.created` é publicado? | Ver logs do servidor; OU adicionar `console.log` em `bus.publish` temporariamente | Route handler caiu antes do publish |
| `requesterId` correto? | `SELECT requester_id FROM consultations WHERE id='<CID>';` deve = id do usuário logado | UUID drift, S1 logado é outro |
| Listener está inscrito? | Ver `bus['listeners'].size` no log de boot do `/api/events` | EventSource fechou cedo (BB-007: aconteceria se houvesse loop antes do fix) |
| Snackbar dispara mas estado não muda? | `console.log` dentro do handler `useRealtime` | `load()` está caindo silenciosamente (network); ou `ev.consultationId !== params.id` |

**Comando de diagnóstico rápido** (server-side, com nodemon ou em terminal anexo):

```bash
# Tail do log do dev server
pnpm dev 2>&1 | grep -E '\[event-bus\]|\[unhandled\]|/api/events'
```

Erros típicos:

- `Uncaught EvalError: ... 'unsafe-eval' is not an allowed source of script` no console do browser → CSP de dev está estrita demais; verifique [`next.config.mjs`](../next.config.mjs) tem o `IS_DEV` carve-out para `'unsafe-eval'` e `ws:`.
- `EventSource error` repetido a cada ~500ms → sessão expirou, browser está re-tentando. BB-007 fix garante que para após `readyState === CLOSED`.
- `[event-bus] listener threw` no log do servidor → algum handler do client lançou e foi engolido (esperado, mas avise quem está vendo).

---

## 6. Adicionando um novo tipo de evento

Caso de uso real: notificar quando a consulta **muda de assignee** (não acontece hoje, mas é pedido frequente).

### 6.1 Estender o tipo no event-bus

```ts
// src/lib/realtime/event-bus.ts
export interface RealtimeEvent {
  type: 'parecer.created' | 'consultation.updated' | 'consultation.assigned';  // ← novo
  consultationId: string;
  at: string;
}
```

### 6.2 Publicar no momento certo

```ts
// src/app/api/consultations/[id]/assign/route.ts
// Após a transitionStatus bem-sucedida e bus.publish atual:
const requesterId = getRequesterIdOf(params.id);
if (requesterId) {
  bus.publish(requesterId, {
    type: 'consultation.assigned',  // ← novo tipo
    consultationId: params.id,
    at: new Date().toISOString(),
  });
}
```

### 6.3 Cliente: adicionar listener

```ts
// src/lib/realtime/use-realtime.ts
const onAssigned = (e: MessageEvent) => {
  try { ref.current(JSON.parse(e.data)); } catch { /* ignore */ }
};
src.addEventListener('consultation.assigned', onAssigned);
// ... e o cleanup correspondente em return ()
```

### 6.4 UI: reagir

```ts
// src/app/(app)/consultations/[id]/page.tsx
useRealtime((ev) => {
  if (ev.consultationId !== params.id) return;
  if (ev.type === 'consultation.assigned') {
    setToast('Um especialista assumiu sua teleconsultoria.');
    void load();
  } else if (ev.type === 'parecer.created') {
    setToast('Você recebeu um novo parecer.');
    void load();
  } else {
    void load();
  }
});
```

### 6.5 Cenário BDD

Adicione em [`parecer-and-realtime.feature`](bdd/parecer-and-realtime.feature):

```gherkin
Cenário: Solicitante é notificado quando especialista assume a consulta
  Dado que S1 está com SSE conectado
  Quando E1 envia POST /api/consultations/C/assign
  Então o navegador de S1 recebe "consultation.assigned" em < 2s
  E o toast "Um especialista assumiu sua teleconsultoria." é exibido
```

Atualize a [`contract.yaml`](bdd/parecer-and-realtime.contract.yaml) → `scenarios:` com o novo PR-10.

**Nenhuma mudança em event-bus.publish/subscribe internals.** O contrato segue.

---

## 7. Quando trocar SSE por socket.io / WebSocket

Gatilho: você precisa de mensagens **cliente → servidor** em tempo real (não apenas notificações).

Casos hipotéticos no ReNTAI:

- Chat ao vivo entre SOLICITANTE e ESPECIALISTA durante a discussão do caso.
- Cursores compartilhados / co-edição do parecer.
- Sinalização de "estou digitando".

Receita de migração (preserva contratos públicos):

1. **Instale**:
   ```bash
   pnpm add socket.io
   pnpm add -D @types/socket.io
   ```

2. **Substitua o transporte** ([`/api/events/route.ts`](../src/app/api/events/route.ts)):
   - Crie um custom server (`server.js`) que monta socket.io em cima do http server do Next (precisa abandonar `next start` ou usar [Next custom server](https://nextjs.org/docs/pages/building-your-application/configuring/custom-server)).
   - O handler de `connection` faz: `socket.join(`user:${user.id}`);` — mesma semântica de per-user channel.

3. **Mude o publisher** (`event-bus.ts`):
   - `bus.publish(userId, event)` chama `io.to(`user:${userId}`).emit(event.type, event)`.
   - Interface `EventBus` permanece a mesma para o resto do app.

4. **Mude o hook cliente** (`use-realtime.ts`):
   ```ts
   import { io } from 'socket.io-client';
   const socket = io({ withCredentials: true });
   socket.on('parecer.created', handler);
   socket.on('consultation.updated', handler);
   ```

5. **Rotas, repo, schema, BDD não mudam.** O contrato em [`parecer-and-realtime.contract.yaml`](bdd/parecer-and-realtime.contract.yaml) → `event_bus_contract` segue valendo; só a implementação trocou.

**Trade-offs em produção** ao migrar:

- Custom server quebra o suporte a Vercel (que assume App Router + Edge). Precisa de container.
- Sticky sessions obrigatórias se houver múltiplas instâncias (socket.io-redis adapter resolve).
- Bundle do cliente cresce ~150KB.

---

## 8. Operação em escala — quando promover o EventBus para Redis

O `EventBus` atual é in-process. Significa:

- **Funciona em uma instância única.**
- Se você rodar `pnpm dev` em duas portas (ou escalar horizontalmente atrás de um LB), o publish em um processo NÃO chega aos subscribers do outro.

Gatilho de migração: você passou de 1 instância para 2+.

### 8.1 Recipe Redis pub/sub

```ts
// src/lib/realtime/event-bus.ts (substituição)
import Redis from 'ioredis';
const pub = new Redis(process.env.REDIS_URL!);
const sub = new Redis(process.env.REDIS_URL!);

class RedisEventBus {
  private readonly local = new Map<string, Set<Listener>>();
  constructor() {
    sub.psubscribe('rentai:user:*');
    sub.on('pmessage', (_pattern, channel, message) => {
      const userId = channel.replace('rentai:user:', '');
      const event = JSON.parse(message) as RealtimeEvent;
      this.local.get(userId)?.forEach((fn) => { try { fn(event); } catch {} });
    });
  }
  subscribe(userId: string, fn: Listener): () => void {
    let set = this.local.get(userId) ?? new Set();
    this.local.set(userId, set);
    set.add(fn);
    return () => { set.delete(fn); if (!set.size) this.local.delete(userId); };
  }
  publish(userId: string, event: RealtimeEvent): void {
    void pub.publish(`rentai:user:${userId}`, JSON.stringify(event));
  }
  reset(): void { this.local.clear(); }
}
```

**Nenhuma mudança nas rotas ou no client.** A interface `{subscribe, publish, reset}` é estável.

### 8.2 Capacity planning para SSE

- Cada conexão SSE = 1 socket TCP idle + listener no Set + heartbeat timer.
- Node.js single-thread, default `ulimit -n` 1024. Eleve em prod (`ulimit -n 65536`).
- Cloudflare default limita conexões idle a 100s; o heartbeat de 15s mantém viva.
- nginx default `proxy_read_timeout 60s` → suba para `600s` ou desabilite para `/api/events`:
  ```nginx
  location /api/events {
    proxy_pass http://backend;
    proxy_read_timeout 24h;
    proxy_buffering off;        # CRÍTICO — sem isso, SSE não flush'a
  }
  ```

---

## 9. Verificação contínua — fitness functions

```bash
# FF-R1 — toda db.transaction em repository.ts usa .immediate() (BB-005)
grep -nE 'db\.transaction\(' src/lib/repository.ts | grep -v 'tx\.immediate'
# ✅ nenhum match

# FF-R2 — bus.publish sempre recebe userId (não broadcast)
grep -nE 'bus\.publish\(' src/ -r
# ✅ todos os hits têm 2 args: (userId, event)

# FF-R3 — /api/events emite heartbeat de 15s
grep -nE 'setInterval\(.*15000' src/app/api/events/route.ts
# ✅ pelo menos um match

# FF-R4 — useRealtime fecha EventSource em falha permanente (BB-007)
grep -nE 'EventSource\.CLOSED' src/lib/realtime/use-realtime.ts
# ✅ pelo menos um match

# FF-R5 — UPDATE de status passa pela state machine
grep -nE 'UPDATE consultations SET status' src/lib/repository.ts
# ✅ todos os hits estão dentro de transitionStatus | createParecerAndClose | createConsultation

# FF-R6 — PATCH /status fan-out para requester+assignee (BB-013)
grep -nE 'bus\.publish' src/app/api/consultations/\[id\]/status/route.ts
# ✅ publica para um Set contendo requester+assignee, não só requester
```

Wrapper:

```bash
cat > scripts/fitness-realtime.sh << 'EOF'
#!/usr/bin/env bash
set -e
echo "FF-R1..."; ! grep -nE 'db\.transaction\(' src/lib/repository.ts | grep -v 'tx\.immediate' | grep .
echo "FF-R3..."; grep -qE 'setInterval\(.*15000' src/app/api/events/route.ts
echo "FF-R4..."; grep -qE 'EventSource\.CLOSED' src/lib/realtime/use-realtime.ts
echo "all green"
EOF
chmod +x scripts/fitness-realtime.sh
```

---

## 10. Checklist de produção

- [ ] **Reverse proxy** configurado para SSE (`proxy_buffering off`, `proxy_read_timeout` longo).
- [ ] **`COOKIE_SECURE=true`** + HTTPS — `/api/events` carrega o cookie de sessão.
- [ ] **Limite de conexões** elevado (`ulimit -n 65536` no Linux; suba `fs.file-max` se necessário).
- [ ] **Monitoring** de SSE: alerta se `bus.listeners.size` cresce sem decrescer (vaza), ou se a média de listeners por user > 5 (browser não está fechando tabs).
- [ ] **Heartbeat** de 15s confirmado em ambiente de prod (curl -N por 60s deve receber 4 pings).
- [ ] **CSP** em produção NÃO contém `'unsafe-eval'` ou `ws:` (isso é dev-only — ver [`next.config.mjs`](../next.config.mjs) `IS_DEV` branch).
- [ ] **Audit log**: confirme que toda transição de status gera um row em `status_events` (use `EXPLAIN QUERY PLAN` para garantir índice em `(consultation_id, at)`).
- [ ] **Tier scale** decidido: se vai para 2+ instâncias, promova `EventBus` para Redis pub/sub ANTES da promoção (FUP-1 no `BUG_BOUNTY.yaml`).
- [ ] **BB-005, BB-007, BB-013** confirmados como fixed na branch que vai pra prod (rode `scripts/fitness-realtime.sh`).
- [ ] **Decisão sobre socket.io**: se o roadmap inclui mensagens cliente→servidor (chat, co-edit), planeje a migração ANTES de adicionar mais subscribers SSE (cada feature nova que entra via SSE é débito de migração depois).

---

## Referências cruzadas

| Documento | Papel |
|---|---|
| [`docs/bdd/parecer-and-realtime.feature`](bdd/parecer-and-realtime.feature) | Contrato Gherkin (9 cenários) |
| [`docs/bdd/parecer-and-realtime.contract.yaml`](bdd/parecer-and-realtime.contract.yaml) | Primer para LLM — como satisfazer o contrato |
| [`docs/adr/0004-realtime.md`](adr/0004-realtime.md) | ADR — por que SSE, quando trocar |
| [`src/lib/repository.ts`](../src/lib/repository.ts) | `createParecerAndClose`, `transitionStatus`, state machine |
| [`src/lib/realtime/event-bus.ts`](../src/lib/realtime/event-bus.ts) | Pub/sub in-process com snapshot iteration |
| [`src/lib/realtime/use-realtime.ts`](../src/lib/realtime/use-realtime.ts) | Cliente — EventSource + handler ref + BB-007 fix |
| [`src/app/api/events/route.ts`](../src/app/api/events/route.ts) | Transporte SSE — heartbeat + cleanup hoisted |
| [`BUG_BOUNTY.yaml`](../BUG_BOUNTY.yaml) | BB-005, BB-007, BB-013 — bugs já fixados nesta área |
| [`MILESTONES.yaml`](../MILESTONES.yaml) M4, M5 | Acceptance evidence original |
| [`docs/guide_ai_validation.md`](guide_ai_validation.md) | Companion guide para §2.4 — mesmo padrão de hands-on |
