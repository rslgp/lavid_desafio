# Guia de configuração — Validação inteligente de documento (DESAFIO §2.4)

> Hands-on, copiar-e-colar. Cobre os três provedores (mock / OpenAI / Hugging Face),
> os 7 cenários BDD em [`docs/bdd/ai-validation.feature`](bdd/ai-validation.feature),
> e o contrato de implementação em [`ai-validation.contract.yaml`](bdd/ai-validation.contract.yaml).

Sumário:

1. [Pré-requisitos](#1-pré-requisitos)
2. [Configuração do `.env` por provedor](#2-configuração-do-env-por-provedor)
3. [Smoke test — o mock está vivo?](#3-smoke-test--o-mock-está-vivo)
4. [Cenário a cenário — como rodar e o que esperar](#4-cenário-a-cenário--como-rodar-e-o-que-esperar)
5. [Trocando o provedor sem mexer no código](#5-trocando-o-provedor-sem-mexer-no-código)
6. [Ajustando o limiar (`AI_VALIDATION_THRESHOLD`)](#6-ajustando-o-limiar-ai_validation_threshold)
7. [Adicionando um 4º provedor (recipe)](#7-adicionando-um-4º-provedor-recipe)
8. [Operação — limpeza, auditoria, troubleshooting](#8-operação--limpeza-auditoria-troubleshooting)
9. [Verificação contínua — fitness functions](#9-verificação-contínua--fitness-functions)
10. [Checklist de produção](#10-checklist-de-produção)

---

## 1. Pré-requisitos

| Item | Versão | Como verificar |
|---|---|---|
| Node.js | 20+ | `node --version` |
| pnpm | 9+ | `pnpm --version` |
| SO | Windows 10/11, macOS, Linux | qualquer |
| Repo | branch `master`, commit `8a5eab6` ou posterior | `git log -1` |

```bash
# Do zero, no diretório `rentai-p01/`:
cp .env.example .env
pnpm install
pnpm db:seed        # cria 2 SOLICITANTE + 2 ESPECIALISTA
pnpm dev            # http://localhost:3000
```

> **Por que pnpm?** O `package.json` declara `pnpm.onlyBuiltDependencies: ["better-sqlite3"]` para que o módulo nativo compile no primeiro `install` sem flags adicionais. `npm`/`yarn` funcionam mas exigem `--build-from-source` manual.

---

## 2. Configuração do `.env` por provedor

A escolha do provedor é feita em **uma única variável** (`AI_PROVIDER`). Os adapters vivem em `src/lib/ai/{mock,openai,hf}-adapter.ts` e são selecionados pela [factory](../src/lib/ai/factory.ts) — o resto do app não muda.

### 2.1 Mock (padrão — recomendado para dev, demo e testes BDD)

```ini
# .env
AI_PROVIDER=mock
AI_VALIDATION_THRESHOLD=0.7
AI_TIMEOUT_MS=8000

# obrigatórios (auth + sidecar HMAC; ver §10)
JWT_SECRET=alguma-string-de-pelo-menos-32-caracteres-aleatoria
JWT_TTL=8h
COOKIE_NAME=rentai_session
COOKIE_SECURE=false   # true em produção HTTPS
```

**Por que mock por padrão?** Determinístico, zero custo, sem dependência externa. Os 7 cenários BDD rodam com `AI_PROVIDER=mock`.

A regra do mock (vive em [`mock-adapter.ts`](../src/lib/ai/mock-adapter.ts)):

| Heurística no `filename` | Score base | Exemplo |
|---|---|---|
| contém `clin`, `exame`, `laudo`, `receit`, `prontu`, `medic` | **0.92** (aceita) | `laudo-cardio.pdf` |
| contém `foto`, `selfie`, `meme`, `random`, `aleatori` | **0.35** (rejeita) | `foto-aleatoria.jpg` |
| `application/pdf` sem hint | **0.78** (aceita) | `documento.pdf` |
| outro | **0.55** (rejeita por margem) | `arquivo.png` |

`score = base + jitter`, onde `jitter ∈ [0, 0.0999]` é derivado do `sha256(bytes)`. Mesmo arquivo → mesmo score (cenário AV-6).

### 2.2 OpenAI Vision (piloto real)

```ini
AI_PROVIDER=openai
AI_VALIDATION_THRESHOLD=0.7
AI_TIMEOUT_MS=8000

OPENAI_API_KEY=sk-...                  # obrigatório quando AI_PROVIDER=openai
OPENAI_MODEL=gpt-4o-mini               # padrão

JWT_SECRET=...
```

O adapter ([`openai-adapter.ts`](../src/lib/ai/openai-adapter.ts)) faz:

```
POST https://api.openai.com/v1/chat/completions
  model: $OPENAI_MODEL
  response_format: json_object
  messages:
    - system: "Strict classifier. Return {is_clinical, confidence, reason}."
    - user: [text + image_url(data:$mime;base64,$bytes)]
```

Resposta esperada (JSON, validada defensivamente — BB-015):

```json
{ "is_clinical": true, "confidence": 0.93, "reason": "Laudo de eletrocardiograma" }
```

**Custo aproximado** (gpt-4o-mini, 2025-Q1): ~US$ 0.0001 por validação de PDF de 1 página. Rate limit local: **10 chamadas/min por usuário** (BB-009).

### 2.3 Hugging Face Inference API (OSS, sem fine-tuning)

```ini
AI_PROVIDER=huggingface
AI_VALIDATION_THRESHOLD=0.7
AI_TIMEOUT_MS=8000

HF_API_TOKEN=hf_...                                       # obrigatório
HF_MODEL=microsoft/dit-base-finetuned-rvlcdip             # padrão (DocType DiT)

JWT_SECRET=...
```

O adapter ([`hf-adapter.ts`](../src/lib/ai/hf-adapter.ts)) envia os bytes brutos para o modelo de classificação documental do Microsoft DiT, que retorna 16 classes. As classes consideradas clínicas:

```ts
const CLINICAL_LABELS = new Set(['medical', 'questionnaire', 'scientific_report', 'form']);
```

> **Trade-off:** `microsoft/dit-base-finetuned-rvlcdip` é treinado em formulários genéricos, não em prontuários BR. Em produção, fine-tune em um dataset clínico ou troque por um modelo dedicado.

---

## 3. Smoke test — o mock está vivo?

Com o servidor rodando (`pnpm dev`), em outro terminal:

```bash
# 1. Login como solicitante (cookie vai para -c cookies.txt)
curl -i -c cookies.txt -X POST http://localhost:3000/api/auth/login \
  -H 'content-type: application/json' \
  -d '{"email":"solic1@aps.local","password":"rentai123"}'
# Esperado: HTTP/1.1 200 OK, Set-Cookie: rentai_session=...

# 2. Gere um PDF mínimo (qualquer ferramenta serve; aqui um truque para o mock)
printf '%%PDF-1.4\n%%fake mas com magic bytes corretos\n%%%%EOF' > /tmp/laudo-cardio.pdf

# 3. Envie para validação
curl -i -b cookies.txt -X POST http://localhost:3000/api/uploads/validate \
  -F 'file=@/tmp/laudo-cardio.pdf;type=application/pdf'
```

Resposta esperada (HTTP 200):

```json
{
  "accepted": true,
  "score": 0.95,
  "threshold": 0.7,
  "provider": "mock",
  "providerVersion": "mock@1.0.0",
  "uploadKey": "9f3a...32hex",
  "filename": "laudo-cardio.pdf",
  "mime": "application/pdf",
  "sizeBytes": 56,
  "sha256": "abc...64hex"
}
```

Se você não vê 200, vá direto à seção [§8 Troubleshooting](#8-operação--limpeza-auditoria-troubleshooting).

---

## 4. Cenário a cenário — como rodar e o que esperar

Cada cenário do [`.feature`](bdd/ai-validation.feature) abaixo, com comando e resposta esperada.

### AV-1 — Anexo clínico é aceito

```bash
printf '%%PDF-1.4\n%%conteudo\n%%%%EOF' > /tmp/laudo-cardio.pdf
curl -s -b cookies.txt -X POST http://localhost:3000/api/uploads/validate \
  -F 'file=@/tmp/laudo-cardio.pdf;type=application/pdf' | jq .
```

✅ `accepted: true`, `score >= 0.7`, `uploadKey` com 32 chars hex.

### AV-2 — Anexo não-clínico é rejeitado com score visível

```bash
# JPG mínimo (3 bytes de magic + lixo)
printf '\xff\xd8\xff\x00random' > /tmp/foto-aleatoria.jpg
curl -i -b cookies.txt -X POST http://localhost:3000/api/uploads/validate \
  -F 'file=@/tmp/foto-aleatoria.jpg;type=image/jpeg'
```

✅ HTTP 422, body inclui `"score": <0.7`, `"threshold": 0.7`, e `"message"` com `"0.XX abaixo do limiar 0.70"`.
✅ `ls uploads/staging/` não contém o arquivo (não persiste rejeitados).

### AV-3 — Provedor de IA fora do ar retorna 503

Simulação por env (sem precisar derrubar OpenAI):

```bash
# Pare o servidor, mude .env:
echo 'AI_PROVIDER=openai'      >> .env
echo 'OPENAI_API_KEY='         >> .env   # vazio → ProviderError no primeiro classify
pnpm dev
```

Agora chame `/api/uploads/validate` com um PDF qualquer:

✅ HTTP 503, body `{"error":"ai_unavailable","message":"Serviço de IA indisponível no momento."}`.

Para simular `ECONNREFUSED` real: configure `OPENAI_API_KEY` válido mas bloqueie o host com firewall (`sudo iptables -A OUTPUT -d api.openai.com -j REJECT`).

### AV-4 — SOT do veredito + sidecar HMAC é uma vez só

```bash
# Após um AV-1 bem-sucedido, capture o uploadKey:
KEY=$(curl -s -b cookies.txt -X POST http://localhost:3000/api/uploads/validate \
       -F 'file=@/tmp/laudo-cardio.pdf;type=application/pdf' | jq -r .uploadKey)

# Crie a consulta:
curl -s -b cookies.txt -X POST http://localhost:3000/api/consultations \
  -H 'content-type: application/json' \
  -d "{\"patientLabel\":\"M.S.\",\"patientBirthdate\":\"1980-01-01\",\"specialty\":\"CARDIOLOGIA\",\"hypothesis\":\"dor torácica\",\"clinicalHistory\":\"HAS controlada\",\"uploadKey\":\"$KEY\"}"
# ✅ 201 {"id":"<consult-uuid>"}

# Tente novamente com a MESMA uploadKey:
curl -i -b cookies.txt -X POST http://localhost:3000/api/consultations \
  -H 'content-type: application/json' \
  -d "{\"patientLabel\":\"M.S.\",\"patientBirthdate\":\"1980-01-01\",\"specialty\":\"CARDIOLOGIA\",\"hypothesis\":\"x\",\"clinicalHistory\":\"y\",\"uploadKey\":\"$KEY\"}"
# ✅ 422 validation_failed; sidecar já foi removido na primeira promoção (replay-defense)
```

Confirme persistência no SQLite:

```bash
sqlite3 data/rentai.db "SELECT score, threshold_applied, provider, provider_version, validated_at FROM ai_validations WHERE consultation_id='<consult-uuid>';"
# ✅ score idêntico ao que apareceu no dropzone; validated_at é o instante da classificação (não da criação)
```

### AV-5 — Adulterar o sidecar invalida a promoção

```bash
# 1. Valide um arquivo → obtém uploadKey K
KEY=$(curl -s -b cookies.txt -X POST http://localhost:3000/api/uploads/validate \
       -F 'file=@/tmp/laudo-cardio.pdf;type=application/pdf' | jq -r .uploadKey)

# 2. Adultere o sidecar: troque o score para 0.05
META="uploads/staging/$KEY.meta.json"
jq '.score = 0.05' "$META" > "$META.tmp" && mv "$META.tmp" "$META"

# 3. Tente criar a consulta
curl -i -b cookies.txt -X POST http://localhost:3000/api/consultations \
  -H 'content-type: application/json' \
  -d "{\"patientLabel\":\"X\",\"patientBirthdate\":\"1980-01-01\",\"specialty\":\"CARDIOLOGIA\",\"hypothesis\":\"abc\",\"clinicalHistory\":\"def\",\"uploadKey\":\"$KEY\"}"
# ✅ HTTP 422; HMAC do score adulterado não bate com a assinatura → consumeStaged retorna null
# ✅ Nenhuma linha em ai_validations para esse uploadKey
```

### AV-6 — Mock é determinístico para o mesmo input

Script de verificação:

```bash
# Em um terminal interativo Node:
node -e '
  const { MockClassifier } = require("./.next/server/src/lib/ai/mock-adapter.js");  // ou via tsx
  const c = new MockClassifier();
  const bytes = Buffer.from("conteudo de teste");
  Promise.all([
    c.classify({ bytes, filename: "laudo.pdf", mime: "application/pdf" }),
    c.classify({ bytes, filename: "laudo.pdf", mime: "application/pdf" }),
  ]).then(([a, b]) => console.assert(a.score === b.score, "mock não-determinístico!"));
'
```

Ou simplesmente: chame `/api/uploads/validate` duas vezes com o mesmo arquivo e verifique no JSON de resposta que `score` é idêntico.

### AV-7 — MIME spoofing rejeitado (BB-010 implícito)

```bash
# Cria HTML mas renomeia para .pdf e força Content-Type
echo '<html>evil</html>' > /tmp/evil.pdf
curl -i -b cookies.txt -X POST http://localhost:3000/api/uploads/validate \
  -F 'file=@/tmp/evil.pdf;type=application/pdf'
# ✅ HTTP 415 unsupported_media — magic bytes %PDF- ausentes
# ✅ Classifier NÃO é chamado (não consome quota)
```

---

## 5. Trocando o provedor sem mexer no código

A porta hexagonal isola a troca em **uma única variável**. O fluxo é:

```
.env  ─→  factory.ts  ─→  src/lib/ai/<provider>-adapter.ts
            (lê AI_PROVIDER, instancia, cacheia)
```

```bash
# Trocar mock → openai:
sed -i 's/^AI_PROVIDER=.*/AI_PROVIDER=openai/' .env
echo 'OPENAI_API_KEY=sk-...' >> .env
pnpm dev   # reinicia, factory.ts re-lê env na primeira chamada
```

**Sem rebuild, sem refactor, sem migration.** Os 7 cenários BDD continuam verdes (AV-1/AV-2 com regras heurísticas diferentes; AV-3 com falha real do provedor).

---

## 6. Ajustando o limiar (`AI_VALIDATION_THRESHOLD`)

```bash
# Mais permissivo:
sed -i 's/^AI_VALIDATION_THRESHOLD=.*/AI_VALIDATION_THRESHOLD=0.5/' .env

# Mais rigoroso:
sed -i 's/^AI_VALIDATION_THRESHOLD=.*/AI_VALIDATION_THRESHOLD=0.85/' .env
```

A função [`getThreshold()`](../src/lib/ai/factory.ts) valida `Number.isFinite(n) && 0 <= n <= 1`. Valores inválidos (`"abc"`, `"1.5"`, `"-0.2"`) **caem silenciosamente para 0.7** — não crasham o servidor (trade-off documentado em FUP-2 do BUG_BOUNTY).

> **Importante:** o limiar persistido na linha `ai_validations.threshold_applied` é o que estava **no momento da validação**, não no momento da criação da consulta. Mudar o env entre as duas chamadas não retroage.

---

## 7. Adicionando um 4º provedor (recipe)

Caso de uso real: integrar **Anthropic Claude** para classificação documental.

```bash
# 1. Criar o adapter
cat > src/lib/ai/anthropic-adapter.ts << 'EOF'
import type {
  ClassifierInput, ClassifierOutput, DocumentClassifierProvider,
} from './classifier-port';
import { ClassifierProviderError, ClassifierTimeoutError } from './classifier-port';

export class AnthropicClassifier implements DocumentClassifierProvider {
  readonly name = 'anthropic';
  constructor(
    private readonly apiKey: string,
    private readonly model: string = 'claude-haiku-4-5-20251001',
    private readonly timeoutMs: number = 8000,
  ) {}

  async classify(input: ClassifierInput): Promise<ClassifierOutput> {
    if (!this.apiKey) {
      throw new ClassifierProviderError(this.name, new Error('ANTHROPIC_API_KEY missing'));
    }
    const start = Date.now();
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), this.timeoutMs);
    try {
      const res = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: {
          'x-api-key': this.apiKey,
          'anthropic-version': '2023-06-01',
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          model: this.model,
          max_tokens: 256,
          messages: [{
            role: 'user',
            content: [
              { type: 'image', source: { type: 'base64', media_type: input.mime, data: input.bytes.toString('base64') } },
              { type: 'text',  text: 'Classify. Reply ONLY with JSON {"is_clinical":bool,"confidence":0..1}.' },
            ],
          }],
        }),
        signal: ctrl.signal,
      });
      if (!res.ok) throw new ClassifierProviderError(this.name, new Error(`HTTP ${res.status}`));
      const json: any = await res.json();
      const text: string = json?.content?.[0]?.text ?? '{}';
      const verdict = JSON.parse(text) as { is_clinical: boolean; confidence: number };

      // BB-015 — defensive numeric coercion at the source.
      const rawConfidence = Number(verdict?.confidence);
      if (!Number.isFinite(rawConfidence)) {
        throw new ClassifierProviderError(this.name, new Error('verdict missing numeric confidence'));
      }
      const clamped = Math.min(1, Math.max(0, rawConfidence));
      const score = verdict.is_clinical ? clamped : Math.min(0.49, clamped);

      return {
        score: Number(score.toFixed(4)),
        provider: this.name,
        providerVersion: `${this.model}@anthropic`,
        raw: verdict,
        latencyMs: Date.now() - start,
      };
    } catch (e: any) {
      if (e?.name === 'AbortError') throw new ClassifierTimeoutError(Date.now() - start);
      if (e instanceof ClassifierProviderError) throw e;
      throw new ClassifierProviderError(this.name, e);
    } finally {
      clearTimeout(timer);
    }
  }
}
EOF
```

```ts
// 2. Registrar na factory (src/lib/ai/factory.ts)
import { AnthropicClassifier } from './anthropic-adapter';
// ...
switch (provider) {
  case 'anthropic':
    cached = new AnthropicClassifier(
      process.env.ANTHROPIC_API_KEY || '',
      process.env.ANTHROPIC_MODEL || 'claude-haiku-4-5-20251001',
      timeoutMs,
    );
    break;
  // ... (mock, openai, huggingface)
}
```

```ini
# 3. .env.example — documentar
ANTHROPIC_API_KEY=
ANTHROPIC_MODEL=claude-haiku-4-5-20251001
```

```ini
# 4. .env — ligar
AI_PROVIDER=anthropic
ANTHROPIC_API_KEY=sk-ant-...
```

```bash
# 5. Verificar — os 7 cenários BDD continuam verdes com o novo provider:
pnpm typecheck        # ✓
# Rode os smoke tests da seção §3 e §4.
```

Adicione uma linha no [`docs/adr/0003-ai-provider.md`](adr/0003-ai-provider.md) listando o novo provedor.

> **Nenhuma** das demais 38 arquivos do projeto muda. Esse é o valor da porta.

---

## 8. Operação — limpeza, auditoria, troubleshooting

### 8.1 Estrutura de diretórios `uploads/`

```
uploads/
├── staging/          ← curto prazo: blob + sidecar HMAC. TTL 24h (auto-prune no boot).
│   ├── <key>-<file>
│   └── <key>.meta.json
└── attachments/      ← permanente: dono é a linha em consultations. NUNCA pruned.
    └── <consultation-id>-<file>
```

### 8.2 Auditar uma validação específica

```sql
-- Conecte: sqlite3 data/rentai.db

SELECT
  c.id,
  c.patient_label,
  c.created_at        AS consult_created_at,
  ai.validated_at     AS ai_verdict_at,        -- DESAFIO §2.4 ←
  ai.provider,
  ai.provider_version,
  ai.score,
  ai.threshold_applied,
  ai.accepted,
  json_extract(ai.raw_response_json, '$.is_clinical') AS verdict_bool
FROM consultations c
JOIN ai_validations ai ON ai.consultation_id = c.id
WHERE c.id = '<consultation-uuid>';
```

A diferença entre `consult_created_at` e `ai_verdict_at` mostra o intervalo de janela de staging (BB-016 garante que `ai_verdict_at` é o momento real da IA, não da criação da consulta).

### 8.3 Limpar staging manualmente

```bash
rm -f uploads/staging/*
```

O `pruneStagingOrphans()` faz isso automaticamente no boot para arquivos com `mtime > UPLOAD_ORPHAN_TTL_MS` (24h por padrão).

### 8.4 Erros comuns e diagnóstico

| Sintoma | Causa provável | Ação |
|---|---|---|
| `401 unauthenticated` na rota de validate | Cookie de sessão ausente | Repita o login (`§3`) e use `-b cookies.txt` |
| `403 forbidden_role` | Logado como ESPECIALISTA | Só SOLICITANTE pode validar. Use `solic1@aps.local` |
| `415 unsupported_media` em arquivo PDF/PNG/JPG real | Sniff de magic bytes falhou (BB-010) | Garanta que `Content-Type` no curl bate com o real (`%PDF-` para PDF) |
| `422 file_too_large` | `file.size > UPLOAD_MAX_BYTES` (10MB) | Reduza ou eleve `UPLOAD_MAX_BYTES` |
| `429 rate_limited` | Burst > 10 chamadas em ~10s para o mesmo user (BB-009) | Espere ~60s ou ajuste `LIMITS.aiValidate` em `src/lib/rate-limit.ts` |
| `503 ai_unavailable` | (a) provedor real fora do ar; (b) score NaN; (c) `OPENAI_API_KEY`/`HF_API_TOKEN` ausente | Verifique `pnpm dev` logs; o `[unhandled]` aparece se for outra causa |
| `422` com `score: null` na resposta | Score retornado é NaN (BB-015 deveria mascarar para 503) | Verifique se você está em commit pós-BB-015 (`git log -- src/lib/ai/openai-adapter.ts`) |
| Consulta criada com `validated_at` muito posterior ao upload | Você está em commit pré-BB-016 | Atualize para `master` ou aplique o fix de BB-016 manualmente |
| `JWT_SECRET is required in production` no boot | `NODE_ENV=production` sem `JWT_SECRET` | Defina `JWT_SECRET` no env de prod (BB-002 / BB-012) |

### 8.5 Logs do provedor

```bash
# Tail do log do Next em dev:
pnpm dev | grep -E '\[(unhandled|uploads|ai)\]'
```

A `raw_response_json` do provedor é persistida server-side mas **nunca** ecoada ao cliente (LGPD + privacidade do prompt). Consulte via SQL:

```sql
SELECT raw_response_json FROM ai_validations WHERE consultation_id = '<uuid>';
```

---

## 9. Verificação contínua — fitness functions

Cada regra que não pode regredir tem um grep correspondente. Veja [`ai-validation.contract.yaml`](bdd/ai-validation.contract.yaml) → `fitness_functions`. Os principais:

```bash
# FF-1 — validated_at é sempre inserido explicitamente (BB-016)
grep -nE 'INSERT INTO ai_validations' src/lib/repository.ts | grep -v 'validated_at'
# Espera: nenhum match

# FF-2 — score nunca é formatado sem checagem de finitude (BB-015)
grep -nE 'score\.toFixed' src/ -r | grep -v 'isFinite'
# Espera: nenhum match fora de blocos guardados

# FF-3 — file.type nunca é confiado sozinho (BB-010)
grep -nE 'ALLOWED_MIMES\.has\(file\.type\)' src/ -r
# Espera: todo hit está em bloco que também chama sniffMime(bytes)

# FF-4 — classifier é chamado de um único lugar (SOT — AV-4)
grep -nE '\.classify\(' src/app/ src/lib/ -r
# Espera: exatamente UM match em src/lib/services/validate-upload.ts

# FF-5 — fallback do JWT_SECRET falha-fechado em prod (BB-002/BB-012)
grep -nE 'dev-secret-change-me' src/ -r
# Espera: todo hit é gated por NODE_ENV === 'production' throw

# Typecheck — invariantes de tipo do contrato
pnpm tsc --noEmit -p tsconfig.json
# Espera: zero erros em src/ (scripts/verify.ts pode ter erros pré-existentes)
```

Integre em um pre-commit hook ou no CI:

```bash
# Exemplo de script wrapper:
cat > scripts/fitness.sh << 'EOF'
#!/usr/bin/env bash
set -e
echo "FF-1..."; ! grep -nrE 'INSERT INTO ai_validations' src/lib/repository.ts | grep -v 'validated_at' | grep .
echo "FF-2..."; ! grep -nrE 'score\.toFixed' src/ | grep -v 'isFinite' | grep .
echo "FF-3..."; for h in $(grep -lnE 'ALLOWED_MIMES\.has\(file\.type\)' -r src/); do grep -q 'sniffMime' "$h" || { echo "FAIL: $h"; exit 1; }; done
echo "FF-4..."; test $(grep -nrE '\.classify\(' src/app/ src/lib/ | wc -l) -eq 1
echo "FF-5..."; ! grep -nrE 'dev-secret-change-me' src/ | grep -v "production" | grep .
echo "all green"
EOF
chmod +x scripts/fitness.sh
```

---

## 10. Checklist de produção

Antes de promover para um ambiente que não é o seu laptop:

- [ ] `JWT_SECRET` definido com **string aleatória de 32+ chars** (e não a fallback dev).
  ```bash
  node -e 'console.log(require("crypto").randomBytes(48).toString("base64url"))'
  ```
- [ ] `COOKIE_SECURE=true` (cookies só por HTTPS).
- [ ] `NODE_ENV=production` (ativa fail-closed no JWT_SECRET — BB-002/BB-012).
- [ ] `AI_PROVIDER` apontando para o provedor real (não `mock`).
- [ ] `AI_VALIDATION_THRESHOLD` calibrado com dados reais (audite as últimas N validações via SQL).
- [ ] `OPENAI_API_KEY` / `HF_API_TOKEN` rotacionados e armazenados em secret manager (não em `.env` plaintext).
- [ ] Reverse proxy seta `X-Forwarded-For` (para `clientKey()` no rate limiter funcionar — BB-008/BB-009).
- [ ] `next.config.mjs` security headers ativos (CSP, X-Frame-Options DENY, nosniff — BB-011); confirme com `curl -I https://app/`.
- [ ] `uploads/` em volume persistente; backup do `data/rentai.db`.
- [ ] Cronjob ou supervisor para detectar `pruneStagingOrphans` falhando (não fatal, mas merece alerta — `[uploads] orphan prune failed`).
- [ ] `BUG_BOUNTY.yaml` revisado — em particular **BB-014** (auto-cadastro de ESPECIALISTA) — decisão de produto antes do deploy.
- [ ] Rodar `scripts/fitness.sh` em CI bloqueia merge.
- [ ] `pnpm audit` sem high/critical (FUP-3).

---

## Referências cruzadas

| Documento | Papel |
|---|---|
| [`docs/bdd/ai-validation.feature`](bdd/ai-validation.feature) | O contrato Gherkin (7 cenários) |
| [`docs/bdd/ai-validation.contract.yaml`](bdd/ai-validation.contract.yaml) | Primer para LLM — como satisfazer o contrato |
| [`docs/adr/0003-ai-provider.md`](adr/0003-ai-provider.md) | ADR — porta hexagonal + SOT do veredito |
| [`src/lib/services/validate-upload.ts`](../src/lib/services/validate-upload.ts) | Serviço — toda a lógica de §2.4 |
| [`src/lib/uploads.ts`](../src/lib/uploads.ts) | Sidecar HMAC + magic-byte sniff + lifecycle |
| [`src/lib/ai/`](../src/lib/ai/) | Porta + 3 adapters + factory |
| [`BUG_BOUNTY.yaml`](../BUG_BOUNTY.yaml) | BB-010, BB-012, BB-015, BB-016 — os bugs já resolvidos nesta área |
| [`MILESTONES.yaml`](../MILESTONES.yaml) M3 | Acceptance evidence original |
