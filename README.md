# ReNTAI / CLUSTER-19 — Desafio P01 Fullstack

Entrega do candidato para o **Desafio Técnico P01 — Desenvolvedor(a) Fullstack**
do projeto ReNTAI / LAVID / UFPB. Módulo de **Teleconsultoria com Validação
Inteligente de Documentos** sobre a plataforma V4H.

---

## Por onde começar

1. **Entender o pedido** → [`DESAFIO.yaml`](DESAFIO.yaml)
   Transcrição estruturada do PDF original, fiel ao enunciado em pt-BR.

2. **Entender o plano de equipe** → [`IMPLEMENTATION_PLAN.yaml`](IMPLEMENTATION_PLAN.yaml)
   Decisões de arquitetura, milestones M0..M6, RACI, ADRs antes do código.

3. **Rodar o app** → [`rentai-p01/`](rentai-p01/)
   Implementação Next.js + TypeScript + MUI + better-sqlite3 + SSE.

   ```bash
   cd rentai-p01
   cp .env.example .env
   pnpm install --ignore-workspace
   pnpm rebuild --ignore-workspace better-sqlite3
   pnpm db:seed
   pnpm dev          # → http://localhost:3000
   ```

4. **Verificar critérios automaticamente** →

   ```bash
   cd rentai-p01
   pnpm typecheck     # exit 0
   pnpm verify        # 20/20 asserts cobrindo M0..M6 + DESAFIO §2.x
   ```

5. **Checklist de submissão** → [`rentai-p01/DELIVERY.md`](rentai-p01/DELIVERY.md)

---

## Estrutura do repositório

```
.
├── DESAFIO.yaml                  ← enunciado estruturado (do PDF)
├── Desafio_P01_Fullstack_ReNTAI.docx.pdf  ← PDF original (referência)
├── IMPLEMENTATION_PLAN.yaml      ← plano de equipe + ADRs em stub
├── LLM_BRAIN/                    ← persona durável (brain pack reutilizado)
└── rentai-p01/                   ← aplicação Next.js
    ├── README.md                 ← 6 seções obrigatórias do edital
    ├── DELIVERY.md               ← checklist + template do e-mail
    ├── MILESTONES.yaml           ← execução verificada (20/20)
    ├── BUG_BOUNTY.yaml           ← auditoria offensive-security (bônus)
    ├── docker-compose.yml        ← boot alternativo via container
    ├── docs/
    │   ├── adr/0001..0004.md     ← 4 Architecture Decision Records
    │   ├── architecture/c4-*.md  ← Diagramas C4 (Contexto + Containers)
    │   ├── bdd/*.feature         ← 4 features Gherkin (pt-BR)
    │   ├── openapi.yaml          ← contrato da API (OpenAPI 3.0.3)
    │   └── threat-model.md       ← STRIDE × OWASP × FUPs
    ├── scripts/
    │   ├── seed.ts               ← fixtures de demo
    │   └── verify.ts             ← 20 asserções de aceite
    └── src/                      ← app + lib + components
```

---

## Stack e decisões em uma linha

- **Next.js 14 (App Router) + TypeScript** — server e client no mesmo deploy
  ([ADR-0001](rentai-p01/docs/adr/0001-stack.md))
- **better-sqlite3** — WAL, schema-on-boot, sem container extra
- **MUI** — acessibilidade AA por padrão
- **JWT em cookie HttpOnly + SameSite=Lax** — imune a XSS
  ([ADR-0002](rentai-p01/docs/adr/0002-auth.md))
- **`DocumentClassifierProvider` (porta hexagonal)** — adapters mock/openai/hf
  intercambiáveis por `AI_PROVIDER`; veredito assinado HMAC
  ([ADR-0003](rentai-p01/docs/adr/0003-ai-provider.md))
- **SSE nativo** — atravessa qualquer proxy, zero deps extras
  ([ADR-0004](rentai-p01/docs/adr/0004-realtime.md))

---

## Como esta entrega atende os bônus do edital (PDF §5)

| Bônus | Onde |
|---|---|
| **Spec-driven** (OpenAPI antes do código) | [`docs/openapi.yaml`](rentai-p01/docs/openapi.yaml) |
| **TDD/BDD** (testes cobrindo fluxos críticos) | [`scripts/verify.ts`](rentai-p01/scripts/verify.ts) 20 asserts + [`docs/bdd/*.feature`](rentai-p01/docs/bdd/) |
| **Contract-first** (interfaces formais entre camadas) | OpenAPI + porta `DocumentClassifierProvider` |
| **ADRs** (formato Nygard) | [`docs/adr/0001..0004.md`](rentai-p01/docs/adr/) |
| **Diagramas C4** (Contexto + Containers) | [`docs/architecture/`](rentai-p01/docs/architecture/) |
| **Trade-offs explícitos** | [`docs/threat-model.md`](rentai-p01/docs/threat-model.md) + ADRs §Alternatives §Consequences + README §5 |
| **Abordagem estruturada** (intenção antes do código) | [`IMPLEMENTATION_PLAN.yaml`](IMPLEMENTATION_PLAN.yaml) + [`LLM_BRAIN/`](LLM_BRAIN/) (brain pack durável) |

---

## Submissão (DESAFIO §entrega)

- **Para:** `selecao.rentai@lavid.ufpb.br`
- **Assunto:** `Desafio ReNTAI 2026 — P01 — [Seu Nome]`
- Template completo em [`rentai-p01/DELIVERY.md`](rentai-p01/DELIVERY.md).

A seção `Ferramentas de IA utilizadas` (§4) — **obrigatória** sob pena de
desclassificação — está em [`rentai-p01/README.md`](rentai-p01/README.md#6-ferramentas-de-ia-utilizadas).
