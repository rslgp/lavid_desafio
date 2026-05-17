# DELIVERY — checklist final + template de submissão

> Este documento orienta o passo final da entrega ao LAVID/UFPB conforme
> [DESAFIO.yaml §entrega](../DESAFIO.yaml). Tudo que está abaixo é
> **operacional** — nenhuma decisão técnica é reaberta aqui.

---

## 1. Checklist pré-submissão (auditável)

Antes de enviar o e-mail:

```bash
cd rentai-p01

# Reset limpo do estado local
rm -rf .next .verify data uploads
cp .env.example .env

# Validação automatizada
pnpm install --ignore-workspace
pnpm rebuild --ignore-workspace better-sqlite3
pnpm typecheck                              # exit 0
pnpm verify                                 # 20/20 passed
pnpm build                                  # production bundle limpo

# Smoke manual do golden path
pnpm db:seed                                # 4 usuários demo
pnpm dev                                    # http://localhost:3000
# → exercitar:
#   1. /register (Solicitante) → /dashboard → Nova Teleconsultoria
#   2. arrastar PDF chamado "laudo-cardio.pdf" → score ≥ 0.7 → criar
#   3. demo rejeição: arrastar arquivo "foto-aleatoria.jpg" → 422 com score visível
#   4. 2ª janela anônima → /register (Especialista, CARDIOLOGIA) →
#      ver consulta como Pendente → Atribuir a mim → Em andamento
#   5. Registrar parecer → notificação SSE chega na janela do Solicitante
#   6. Exportar PDF → resumo binário
```

**Gates objetivos:**

| Gate | Verificação | Esperado |
|---|---|---|
| Compilação TS | `pnpm typecheck` | exit 0 |
| Critérios DESAFIO §2.x | `pnpm verify` | 20 passed · 0 failed |
| Bundle de produção | `pnpm build` | "Compiled successfully" |
| Seed | `pnpm db:seed` | 4 users em `./data/rentai.db` |
| Health | `curl :3000/api/health` | `{status: ok}` |

---

## 2. Repositório público

```bash
# Da raiz do projeto (lavid/), com .gitignore correto:
git init
git add .
git commit -m "feat: entrega P01 — módulo de teleconsultoria ReNTAI"

# GitHub:
gh repo create rentai-p01-challenge --public --source=. --push
# (ou criar manualmente via UI e fazer git remote add + git push)
git remote add origin https://github.com/rslgp/lavid_desafio.git

```

**Verificar antes de tornar público:**

- [ ] `.env` NÃO está versionado (só `.env.example`)
- [ ] `data/*.db` NÃO está versionado
- [ ] `uploads/` NÃO está versionado
- [ ] `node_modules/` NÃO está versionado
- [ ] `.verify/` NÃO está versionado
- [ ] `LICENSE` presente
- [ ] `README.md` renderiza corretamente no GitHub (mermaid + tabelas)
- [ ] Links relativos funcionam: `docs/adr/*`, `docs/architecture/*`, `docs/openapi.yaml`, `docs/threat-model.md`

---

## 3. Template do e-mail de submissão

Conforme [DESAFIO.yaml §entrega](../DESAFIO.yaml):

- **Para:** `selecao.rentai@lavid.ufpb.br`
- **Assunto:** `Desafio ReNTAI 2026 — P01 — Rafael Leão`

**Corpo sugerido:**

```text
Prezada equipe de seleção ReNTAI / LAVID-UFPB,

Segue minha entrega do Desafio Técnico P01 — Módulo de Teleconsultoria
com Validação Inteligente de Documentos.

Repositório público:
  https://github.com/<usuario>/rentai-p01-challenge

Notas de leitura recomendada (em ordem):
  1. README.md             — overview + boot do zero + roteiro de teste
  2. docs/openapi.yaml     — contrato da API (spec-driven)
  3. docs/adr/             — 4 ADRs com trade-offs explícitos
  4. docs/architecture/    — diagramas C4 (Contexto + Containers)
  5. docs/threat-model.md  — STRIDE × OWASP × FUPs
  6. docs/bdd/             — 4 features Gherkin (pareadas com pnpm verify)
  7. MILESTONES.yaml       — execução verificada (20 asserts automatizadas)

Stack: Next.js (App Router, TS) · MUI · better-sqlite3 · JWT cookie · SSE.

Boot em um comando:
  cp .env.example .env && pnpm install && pnpm db:seed && pnpm dev

Validação automatizada de todos os critérios do edital:
  pnpm verify   # 20 passed · 0 failed (M0..M6 + DESAFIO §2.x coverage)

Pontos de orgulho:
  • Veredito da IA com SOT criptográfico (sidecar HMAC-SHA256), sem
    re-classificação no caminho de criação (ADR-0003).
  • Transições de estado atômicas e TOCTOU-safe (transitionStatus com
    expectedFromStatus / expectedAssigneeId revalidados dentro da tx).
  • README §6 "Ferramentas de IA utilizadas" com avaliação honesta.

A seção 5 do README documenta as 10 limitações conhecidas e o que
mudaria em produção.

Atenciosamente,
Rafael Leão
<seu-email>
```

---

## 4. Mapa de evidência DESAFIO → arquivo

| DESAFIO § | Evidência principal |
|---|---|
| §2.1 Autenticação e perfis | `src/lib/auth.ts`, `src/lib/validation/schemas.ts` (registerSchema dual-role), `src/middleware.ts` |
| §2.2 Dashboard | `src/app/(app)/dashboard/page.tsx`, `src/lib/repository.ts::listConsultationsFor` |
| §2.3 Formulário | `src/app/(app)/consultations/new/page.tsx`, `newConsultationSchema` |
| §2.4 Validação IA | `src/lib/ai/*` (port + 3 adapters + factory), `src/lib/uploads.ts` (sidecar HMAC), `ADR-0003` |
| §2.5 Detalhes | `src/app/(app)/consultations/[id]/page.tsx`, `src/lib/pdf/consultation-pdf.ts` |
| §2.6 Realtime | `src/lib/realtime/event-bus.ts`, `src/app/api/events/route.ts`, `src/lib/realtime/use-realtime.ts` |
| §3 README | `README.md` (6 seções na ordem — verificado por `pnpm verify M6 → M6.README`) |
| §4 Uso de IA | `README.md §6` (com avaliação honesta) |
| §Bônus ADRs | `docs/adr/0001..0004.md` |
| §Bônus C4 | `docs/architecture/c4-{context,containers}.md` |
| §Bônus spec-driven | `docs/openapi.yaml` |
| §Bônus TDD/BDD | `docs/bdd/*.feature` + `scripts/verify.ts` (20 asserts) |
| §Bônus trade-offs | `docs/threat-model.md`, ADRs, `README.md §5` |
