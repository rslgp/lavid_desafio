# ADR-0003 — Validação de IA atrás de porta hexagonal, substituível por env var

- **Status**: Accepted
- **Date**: 2026-05-17

## Context
PDF §2.4 exige interface real, documentada e substituível por configuração — score
de confiança, limiar configurável, e persistência do resultado.

## Decision
Definir **`DocumentClassifierProvider`** (porta) em `src/lib/ai/classifier-port.ts`,
com três adapters intercambiáveis:

| Provider     | Quando usar                       | Cobertura |
|--------------|-----------------------------------|-----------|
| `mock`       | dev/test/demo                     | determinístico via sha256 + dicas no nome (`clin`, `exame`, `laudo`) |
| `openai`     | piloto com OpenAI Vision          | usa `gpt-4o-mini` + `response_format: json_object` |
| `huggingface`| produção OSS (DocType classifier) | `microsoft/dit-base-finetuned-rvlcdip` |

Seleção feita uma única vez em `getClassifier()` lendo `AI_PROVIDER`. Limiar
**`AI_VALIDATION_THRESHOLD`** (default 0.7); timeout **`AI_TIMEOUT_MS`** (default 8000).
Em rejeição, o backend devolve **HTTP 422 com `{score, threshold, message}`** e a UI
exibe o score retornado. Em falha do provider, **HTTP 503 `ai_unavailable`**.

### Single source of truth para o veredito da IA
O provider é executado **uma única vez** por upload — em `POST /api/uploads/validate`.
O veredito completo (`score`, `threshold`, `provider`, `providerVersion`, `raw`)
é gravado em um sidecar `*.meta.json` ao lado do blob em `uploads/staging/`, e
**assinado via HMAC-SHA256 com `JWT_SECRET`** sobre os campos:

```
key | sha256(bytes) | score | threshold | provider | providerVersion
```

`POST /api/consultations` chama `promoteStaged(key, consultId)` que:

1. recarrega o sidecar e recomputa a assinatura;
2. compara via `crypto.timingSafeEqual` (não vulnerável a timing-attacks);
3. relê o blob e verifica que o `sha256` ainda bate (defesa em profundidade);
4. move o blob para `uploads/attachments/{consultId}-{filename}`;
5. apaga o sidecar (a chave de staging não pode mais ser replayed).

O score persistido em `ai_validations` é literalmente o mesmo que o usuário viu
no `ScoreBadge` do dropzone — provedores não-determinísticos (OpenAI Vision,
HuggingFace) não podem fazer o valor divergir entre a tela e o banco.

Todo upload aceito persiste em `ai_validations` com `{score, threshold_applied,
provider, provider_version, accepted, raw_response_json, validated_at}` —
auditável e versionado.

## Consequences
**Positivo**
- Trocar provider = editar `.env` e reiniciar; nenhum import muda.
- Testes determinísticos com MockClassifier sem credenciais.
- Auditoria completa (provider + versão + raw) por validação.
- **Veredito da IA tem um único home (SOT)**: o sidecar assinado. O banco
  herda dele, garantido por verificação criptográfica. Nenhuma re-classificação
  no caminho de criação — sem custo extra, sem flap entre tela e DB.
- Resistência a adulteração: trocar o blob por outro arquivo invalida o sha256;
  trocar o `score` no sidecar invalida o HMAC; replay da `uploadKey` falha
  porque o sidecar é removido após o consumo.

**Negativo**
- O sidecar tem TTL implícito: `pruneStagingOrphans()` remove blobs+sidecars
  com `mtime` > `UPLOAD_ORPHAN_TTL_MS` (24h default) na inicialização. Um
  usuário que valida um documento e demora >24h para criar a consulta precisa
  re-uploadar. Aceitável; o erro é claro (`anexo não encontrado, expirado ou
  adulterado — refaça o upload`).

## Alternatives considered
- **Re-classificar no create-time** (versão original): rejeitado por causar
  divergência entre o score mostrado ao usuário e o score persistido em
  provedores não-determinísticos, e por dobrar o custo do provider externo.
- **Token JWT-assinado em vez de sidecar**: equivalente em segurança, mas o
  sidecar facilita auditoria (`ls uploads/staging/`) e prune em massa.
- **Chamada direta no controller**: rejeitado, viola DIP e impede swap por env.
- **Webhook assíncrono**: complica UX para um MVP; o usuário espera resposta
  imediata na tela.
