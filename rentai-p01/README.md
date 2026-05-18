# ReNTAI · Módulo de Teleconsultoria (P01)

> Desafio Técnico P01 — Desenvolvedor(a) Fullstack — LAVID/UFPB / Projeto ReNTAI / CLUSTER-19
> Módulo do **V4H (Video for Health)** para solicitação assíncrona de teleconsultorias
> entre APS e especialistas remotos, com **validação inteligente do documento de apoio**.

**Stack**: Next.js 14 (App Router, TypeScript) · MUI v5 · better-sqlite3 · JWT (cookie HttpOnly) · SSE.

---

## 1. Arquitetura da solução

A aplicação é uma **single Next.js app** que serve UI, API REST e stream SSE no mesmo processo.
A persistência fica em um arquivo SQLite (`./data/rentai.db`) gerenciado por **better-sqlite3**
(síncrono, schema aplicado no boot). A camada de validação documental usa **porta hexagonal**
(`DocumentClassifierProvider`) com adapters intercambiáveis por variável de ambiente.

```
┌──────────────────────────────────────────────────────────────────────┐
│                       Next.js (single process)                       │
│ ┌────────────┐  ┌─────────────┐  ┌──────────────┐  ┌──────────────┐  │
│ │   Pages    │  │ API Routes  │  │   AI Port    │  │   Event Bus  │  │
│ │ (App + MUI)├─►│ /api/*      ├─►│ classifier-  │  │  (in-proc,   │  │
│ │            │  │             │  │ port.ts      │  │   pub/sub)   │  │
│ └────────────┘  └──────┬──────┘  └──────┬───────┘  └──────┬───────┘  │
│                        │                │ adapter         │ SSE      │
│                        ▼                ▼                 ▼          │
│                 better-sqlite3      mock / openai      EventSource   │
│                  ./data/*.db        / huggingface       (client)     │
└──────────────────────────────────────────────────────────────────────┘
```

**Decisões registradas** (1 ADR por escolha não-trivial):

- [docs/adr/0001-stack.md](docs/adr/0001-stack.md) — Por que Next.js + better-sqlite3 + MUI.
- [docs/adr/0002-auth.md](docs/adr/0002-auth.md) — JWT em cookie HttpOnly + bcryptjs.
- [docs/adr/0003-ai-provider.md](docs/adr/0003-ai-provider.md) — Porta de IA substituível por env.
- [docs/adr/0004-realtime.md](docs/adr/0004-realtime.md) — SSE nativo, in-process bus.

**Diagramas C4**:

- [docs/architecture/c4-context.md](docs/architecture/c4-context.md) — atores e sistema.
- [docs/architecture/c4-containers.md](docs/architecture/c4-containers.md) — containers internos.

**Contrato da API** (spec-driven bonus): [docs/openapi.yaml](docs/openapi.yaml) —
OpenAPI 3.0.3 com 13 paths, schemas, responses e security scheme. Cola em
https://editor.swagger.io.

**Threat model**: [docs/threat-model.md](docs/threat-model.md) — STRIDE +
OWASP Top 10 + 7 FUPs para produção.

**BDD (Gherkin pt-BR)**: [docs/bdd/](docs/bdd/) — 4 features pareadas com
`scripts/verify.ts`. Executar `pnpm verify` valida programaticamente os
mesmos cenários.

**Trade-offs explícitos**:

| Decisão | Ganho | Custo |
|--------|-------|------|
| SQLite ao invés de Postgres | Sem container, boot do zero em 1 comando | Escala write-bound limitada |
| SSE ao invés de WebSocket | Atravessa qualquer proxy, zero deps | Unidirecional |
| Bus in-process | Latência mínima | Não escala horizontalmente |
| Porta IA hexagonal | Troca de provider sem mexer no domínio | 1 chamada extra (re-classify no create) |
| MUI ao invés de UI custom | A11y AA, theme rápido | Bundle JS maior |

---

## 2. Como rodar do zero

**Opção A — boot direto (pnpm)** — recomendado para dev:

**Pré-requisitos**: Node.js 20+ (testado em 22 LTS e 24), pnpm 9+ (`npm i -g pnpm`).

```bash
cd rentai-p01
cp .env.example .env
pnpm install
pnpm db:seed        # cria 2 solicitantes + 2 especialistas
pnpm dev            # http://localhost:3000
```

**Opção B — Docker Compose** — para isolar runtime:

```bash
cd rentai-p01
cp .env.example .env
docker compose up --build           # http://localhost:3000
docker compose exec app pnpm db:seed
```

**Verificação automática dos critérios de aceite**:

```bash
pnpm typecheck       # tsc --noEmit
pnpm verify          # 20 assertions cobrindo M0..M6 + DESAFIO §2.x
pnpm verify M3       # só os checks do milestone M3
```

**Credenciais geradas pelo seed**:

| Perfil       | E-mail                       | Senha       |
|--------------|------------------------------|-------------|
| Solicitante  | `solic1@aps.local`           | `rentai123` |
| Solicitante  | `solic2@aps.local`           | `rentai123` |
| Especialista | `esp.cardio@hospital.local`  | `rentai123` |
| Especialista | `esp.raras@hospital.local`   | `rentai123` |

Para reset: `pnpm db:reset`.

---

## 3. Configurando ou substituindo o serviço de validação de IA

A validação documental é definida pela porta
[`DocumentClassifierProvider`](src/lib/ai/classifier-port.ts). Três adapters built-in:

| `AI_PROVIDER` | Adapter                                          | Quando usar           |
|---------------|--------------------------------------------------|-----------------------|
| `mock`        | [mock-adapter.ts](src/lib/ai/mock-adapter.ts)    | dev / test / demo     |
| `openai`      | [openai-adapter.ts](src/lib/ai/openai-adapter.ts)| piloto com Vision     |
| `huggingface` | [hf-adapter.ts](src/lib/ai/hf-adapter.ts)        | OSS (DocType DiT)     |

Variáveis-chave (ver [.env.example](.env.example)):

```env
AI_PROVIDER=mock                  # mock | openai | huggingface
AI_VALIDATION_THRESHOLD=0.7       # rejeição se score < threshold
AI_TIMEOUT_MS=8000

OPENAI_API_KEY=                   # se AI_PROVIDER=openai
OPENAI_MODEL=gpt-4o-mini

HF_API_TOKEN=                     # se AI_PROVIDER=huggingface
HF_MODEL=microsoft/dit-base-finetuned-rvlcdip
```

**Substituir o provider em runtime**: edite `.env`, reinicie. Nenhum código muda.

**Adicionar um novo provider**:
1. Implemente `DocumentClassifierProvider` em `src/lib/ai/seu-adapter.ts`.
2. Registre o branch em `getClassifier()` ([factory.ts](src/lib/ai/factory.ts)).
3. Documente o env esperado.

**Persistência de cada validação** (auditável): tabela `ai_validations` guarda
`score, threshold_applied, provider, provider_version, accepted, raw_response_json, validated_at`.

**Mock heurístico**: nome contendo `clin`, `exame`, `laudo`, `receit`, `prontu`, `medic`
recebe score ≥ 0.92; `foto`, `selfie`, `meme`, `aleator` recebe ≤ 0.45. Útil para demos.

---

## 4. Como testar o fluxo completo

Após `pnpm dev` e `pnpm db:seed`:

**Cadastro com seleção de perfil** (DESAFIO §2.1): a página `/register` aceita
Solicitante OU Especialista. Para Especialista, exige ≥1 especialidade.
Em produção, contas de Especialista exigiriam verificação adicional de
conselho profissional (ver §5 e `docs/threat-model.md` §4).

**PDFs prontos para a demo** ficam em [`samples/`](samples/) — gerados por
`pnpm tsx scripts/build-samples.ts` (idempotente) e checados pelo mock via
`pnpm tsx scripts/verify-samples.ts`:

| Arquivo                                                      | Score mock | Veredito  |
|--------------------------------------------------------------|------------|-----------|
| [`samples/exame-laudo-cardio.pdf`](samples/exame-laudo-cardio.pdf) | ~0.98 | **ACEITO** |
| [`samples/foto-selfie-aleatoria.pdf`](samples/foto-selfie-aleatoria.pdf) | ~0.43 | **REJEITADO** |

1. **Solicitante** — login `solic1@aps.local` / `rentai123` → clique **Nova Teleconsultoria**.
2. Preencha o formulário; arraste [`samples/exame-laudo-cardio.pdf`](samples/exame-laudo-cardio.pdf)
   (o nome ativa a heurística mock e gera score ~0.98).
3. Submeta → redireciona para a tela de detalhes (status **Pendente**).
4. **Demo de rejeição**: tente de novo com [`samples/foto-selfie-aleatoria.pdf`](samples/foto-selfie-aleatoria.pdf)
   — o backend rejeita com 422 e exibe o score (~0.43) na UI.
5. Abra uma 2ª janela anônima e logue como **Especialista** `esp.cardio@hospital.local` / `rentai123`.
   Assim que a janela do Solicitante criar a consulta, um **toast "Nova teleconsultoria"**
   aparece aqui (sem refresh) — clique **Abrir** para ir direto ao detalhe.
6. No dashboard, a nova consulta aparece como **Pendente**. Clique **Ver detalhes**.
   A consulta segue Pendente — sem mutação de estado em GET. Clique **Atribuir a mim**
   para tomá-la (POST `/api/consultations/:id/assign`); o status vira **Em andamento** e
   o solicitante recebe um toast **"Sua consulta foi aceita"** sem refresh.
7. Clique **Registrar parecer**, escreva e submeta. O solicitante recebe um toast
   **"Parecer registrado"** em tempo real.
8. (Opcional) Pelo solicitante, clique **Cancelar** numa consulta em andamento — o
   especialista recebe o toast **"Teleconsultoria cancelada"** com o nome do ator.
8. Volte à janela do Solicitante — toast em tempo real *"Você recebeu um novo parecer"*
   aparece sem reload; o status mudou para **Concluída**.
9. Clique **Exportar PDF** → download do resumo.

**Trocando provider em tempo de execução**: edite `.env` para `AI_PROVIDER=huggingface`
(precisa de `HF_API_TOKEN`), reinicie `pnpm dev`, refaça o upload. Note no badge do anexo
que o `provider` muda.

**Health check**: `curl http://localhost:3000/api/health` → `{status: "ok", deps: {...}}`.

---

## 5. Limitações conhecidas e o que mudaria em produção

| Item | MVP atual | Em produção |
|------|-----------|-------------|
| Banco | better-sqlite3 (single-writer) | Postgres + Prisma; backup diário |
| Storage de anexos | disco local em `./uploads/{staging,attachments}` | S3 com server-side encryption + retention TTL |
| Provisionamento de Especialista | self-declaração no cadastro (DESAFIO §2.1) | verificação de CRM/CRO/CRM-OD via API do conselho + invite-token administrativo |
| Fila de IA | síncrona | BullMQ/SQS para uploads pesados |
| Event-bus | in-process | Redis pub/sub (mantém a interface do `bus`) |
| Antivírus de upload | não há | ClamAV/Lambda scanner antes de aceitar |
| Assinatura do parecer | texto puro | ICP-Brasil (e-CPF) + carimbo do tempo |
| Audit log | `status_events` + console | OpenTelemetry → SIEM |
| Rate limit | n/a | 5/min em login, 60/min em uploads |
| CSRF | SameSite=Lax + JSON content-type | double-submit cookie em rotas mutativas |
| Multi-tenant | não há | tenant_id em todas as tabelas |
| Refresh token rotation | não há | refresh dedicado, blacklist no logout |
| Testes automatizados | manual via roteiro §4 | Playwright (golden path) + Vitest (state machine + signed staging) em CI |

Outras decisões adiadas estão em
[IMPLEMENTATION_PLAN.yaml `open_questions_deferred`](../IMPLEMENTATION_PLAN.yaml) (raiz do desafio).

---

## 6. Ferramentas de IA utilizadas

### Quais ferramentas
- **Claude Code (Anthropic, modelo Claude Opus 4.7)** — assistente principal.
  Usado interativamente no VSCode como pair-programmer.

### Em quais partes do trabalho
| Frente                                          | Uso da IA |
|-------------------------------------------------|-----------|
| Leitura do PDF do desafio                       | extração estruturada do escopo |
| `IMPLEMENTATION_PLAN.yaml` (plano de equipe)    | geração + iteração com "improve until done" |
| ADRs (0001–0004)                                | rascunho inicial revisado pelo humano |
| Diagramas C4 (mermaid)                          | gerado |
| Esqueleto Next.js + tipos do domínio            | gerado |
| Porta + 3 adapters de IA (mock/openai/hf)       | gerado |
| Repository (better-sqlite3) + state machine     | gerado |
| Pages MUI + componentes domain                  | gerado |
| Este README                                     | gerado, revisado pelo humano |

### Como a IA foi orientada
- **Brain pack durável**: 12 arquivos YAML em `LLM_BRAIN/` foram carregados como contexto
  (princípios L7/L8 de engenharia, UX ICT6, agile principal, decision engine, knowledge base).
  Esses arquivos vieram de outro projeto do mesmo autor (SOLONE), reaproveitados como
  "persona durável" — uma evidência da abordagem estruturada cobrada pelo edital.
- **Spec-first**: o `IMPLEMENTATION_PLAN.yaml` foi escrito **antes** do código, com seções de
  contrato (OpenAPI catalog, ERD, máquina de estados, porta de IA), critérios de aceite por
  marco e ADRs em stub — e a implementação foi pedida em fidelidade ao plano.
- **Persona ICT6**: o pedido explícito "use a persona of highest seniority level" disciplinou
  recusas (ex: rejeitar JWT em localStorage, rejeitar acoplamento do controller ao provider).
- **Tiering S+/S/A+/A obrigatório**: toda task carregava prioridade; funcionalidades S+ (auth,
  validação IA, README com a seção obrigatória, docker-up) eram inegociáveis; bônus eram A+.

### Avaliação honesta — o que funcionou, o que precisou ajuste, o que foi descartado
- **Funcionou bem**: scaffolding rápido (estrutura de pastas, package.json, tema MUI, rotas
  Next.js), redação de ADRs no formato Nygard, refatorações de validação Zod, diagramas C4.
- **Precisou correção humana**:
  - Adapters de IA: a sugestão inicial assumia SDKs (`openai` package); reescrevi para
    `fetch` puro evitando deps extras e mantendo timeout/cancel via `AbortController`.
  - Realtime: a IA propôs socket.io; preferi SSE para não introduzir servidor custom no
    Next.js (registrado em ADR-0004).
- **Descartado**:
  - Estrutura inicial sugeria monorepo `apps/api` + `apps/web` (NestJS); colapsei em uma
    única app Next.js com Route Handlers — instrução do usuário e mais aderente ao prazo.
  - "Sugestões de Redis/BullMQ no MVP" — registradas como next-steps em "Limitações
    conhecidas" ao invés de implementadas.

> *Sem esta seção, a entrega é desclassificada pelo edital. Mantida verificada antes de qualquer commit.*

---

## Apêndice — endpoints

| Método | Rota                                          | Perfil               | Notas |
|--------|-----------------------------------------------|----------------------|-------|
| POST   | `/api/auth/register`                          | público              | Cria **apenas SOLICITANTE**; ESPECIALISTA vem do seed. |
| POST   | `/api/auth/login`                             | público              | E-mail é case-folded para comparação. |
| POST   | `/api/auth/logout`                            | autenticado          | |
| GET    | `/api/auth/me`                                | público (200 sempre) | |
| GET    | `/api/consultations?status&q&from&to&page&pageSize` | autenticado    | `q` é case-insensitive sobre `patient_label` e `specialty`. |
| POST   | `/api/consultations`                          | SOLICITANTE          | Consome `uploadKey` assinado; promove blob para `attachments/`. |
| GET    | `/api/consultations/:id`                      | autenticado          | **Safe method** — não muta estado. |
| POST   | `/api/consultations/:id/assign`               | ESPECIALISTA         | Toma posse de uma consulta PENDENTE → EM_ANDAMENTO. Idempotente para o mesmo usuário. |
| PATCH  | `/api/consultations/:id/status`               | dono                 | Apenas transição → CANCELADA exposta neste endpoint. |
| POST   | `/api/consultations/:id/pareceres`            | ESPECIALISTA assignee | Transição atômica → CONCLUIDA. |
| GET    | `/api/consultations/:id/pdf`                  | autenticado          | Texto sanitizado para WinAnsi (sem crash em emoji/aspa curva). |
| POST   | `/api/uploads/validate` (multipart)           | SOLICITANTE          | Classifica + assina veredito; staging com TTL. |
| GET    | `/api/events` (SSE)                           | autenticado          | Cleanup de subscrição garantido em disconnect/cancel. |
| GET    | `/api/health`                                 | público              | |

### Pipeline de validação documental (resumo)

```
SOLICITANTE       /uploads/validate              IA              /consultations
     │                  │                         │                    │
     │── multipart ────►│                         │                    │
     │                  │── classify(bytes) ─────►│                    │
     │                  │◄────── score, raw ──────│                    │
     │                  │ assina meta (HMAC) +                          │
     │                  │ persiste em staging/                          │
     │◄── uploadKey ────│                                                │
     │                                                                  │
     │── POST { uploadKey, …dados… } ────────────────────────────────►  │
     │                                                                  │ promoteStaged(key):
     │                                                                  │   ① verifica assinatura
     │                                                                  │   ② recomputa sha256
     │                                                                  │   ③ move blob → attachments/
     │                                                                  │   ④ remove meta (anti-replay)
     │                                                                  │ createConsultation(tx)
     │◄── 201 { id } ────────────────────────────────────────────────── │
```

O score gravado em `ai_validations` é literalmente o que o usuário viu no
dropzone — verificado por HMAC, não por re-classificação. Detalhes:
[docs/adr/0003-ai-provider.md](docs/adr/0003-ai-provider.md).
