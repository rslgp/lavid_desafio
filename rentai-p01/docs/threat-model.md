# Threat Model — ReNTAI · Módulo de Teleconsultoria (P01)

> Versão: 0.1 · Data: 2026-05-17
> Escopo: MVP do desafio P01. **Não cobre** infraestrutura de hospedagem,
> aspectos de telecomunicação ou pipelines de IA fora do controle do app.

Este documento aplica STRIDE + OWASP Top 10 (2021) ao módulo. Cada item
identifica **ativo afetado**, **vetor**, **controle implementado**, e
**limitação conhecida** (delta para produção).

---

## 1. Ativos e atores

### Ativos
| Ativo | Sensibilidade | Onde vive |
|---|---|---|
| Anexo clínico (PDF/imagem) | **alta** — dado clínico identificável | `uploads/attachments/` (disco), HMAC do veredito em `uploads/staging/*.meta.json` |
| Pareceres clínicos | **alta** — diagnóstico de profissional | tabela `pareceres` |
| Hipótese diagnóstica + história clínica | **alta** — PII clínico | tabela `consultations` |
| Conta de usuário (e-mail + hash) | **média** — bcryptjs(12) | tabela `users` |
| Token de sessão (JWT) | **alta** — credencial de portador | cookie HttpOnly, em memória do browser |
| Veredito da IA (`ai_validations.raw_response_json`) | **média** — auditoria | tabela; nunca eco para o cliente |
| Trilha de auditoria (`status_events`) | **média** — compliance | tabela; append-only via API |

### Atores (DFD level-1)
- **Solicitante (APS)** — autenticado, cria/cancela suas teleconsultorias
- **Especialista** — autenticado, recebe e responde
- **Visitante** — anônimo (acessa /login, /register, /api/health)
- **Provedor de IA externo** — OpenAI/HuggingFace, chamado **server-side apenas**
- **Atacante externo** — sem credencial, busca acesso indevido / DoS
- **Insider** — usuário válido tentando elevação de privilégio

---

## 2. STRIDE × Mitigações

### S — Spoofing (impersonation)
| Risco | Mitigação | Onde |
|---|---|---|
| Sequestro de sessão via XSS | JWT em cookie `HttpOnly + SameSite=Lax + Secure-em-prod`; CSP `default-src 'self'` | [src/lib/auth.ts](../src/lib/auth.ts), [next.config.mjs](../next.config.mjs) |
| Brute-force de login | Rate limit por IP **antes** do bcrypt (`rateLimiter.take('login:'+ip)`); bcryptjs(12) eleva custo por tentativa | [src/lib/rate-limit.ts](../src/lib/rate-limit.ts), [login/route.ts](../src/app/api/auth/login/route.ts) |
| Email enumeration | Mensagem genérica `invalid_credentials` para usuário ausente OU senha errada | [errors.ts](../src/lib/errors.ts), [login/route.ts](../src/app/api/auth/login/route.ts) |
| Auto-cadastro de Especialista fake | MVP confia na auto-declaração; **prod precisa** verificação de CRM + e-mail institucional + invite-token | README §5 (Limitações) |

### T — Tampering (data integrity)
| Risco | Mitigação | Onde |
|---|---|---|
| Cliente forja score da IA antes de criar consultation | Veredito assinado HMAC-SHA256 no sidecar `*.meta.json`; verificação `crypto.timingSafeEqual` | [uploads.ts](../src/lib/uploads.ts) `promoteStaged()` |
| Cliente troca blob entre validar e criar | sha256 do blob salvo no sidecar; rechecado em promote | uploads.ts |
| Replay da mesma `uploadKey` | Sidecar deletado em promote; key não pode promover duas vezes | uploads.ts, verify M3.6 |
| Mutar status fora da máquina de estados | CHECK constraints em SQL (`status IN (...)`) + state-machine no app (`VALID_TRANSITIONS`); `transitionStatus()` atômico com `db.transaction().immediate()` | [db.ts](../src/lib/db.ts), [repository.ts](../src/lib/repository.ts) |
| SQL injection via filtros do dashboard | 100% prepared statements; Zod valida `listQuerySchema` antes | repository.ts, schemas.ts |
| XSS em hipótese / parecer | React escapa por default; `dangerouslySetInnerHTML` não é usado em nenhum lugar | grep do repo |

### R — Repudiation
| Risco | Mitigação | Onde |
|---|---|---|
| Especialista nega ter registrado parecer | Pareceres + status_events são append-only; `author_id` FK obrigatório; `at` server-side | repository.ts |
| Quem aceitou um anexo com score baixo | `ai_validations` persiste `accepted, score, threshold_applied, provider, provider_version, raw_response_json, validated_at` por consultation | db.ts, ADR-0003 |

### I — Information Disclosure
| Risco | Mitigação | Onde |
|---|---|---|
| Solicitante A vê dados de Solicitante B | `listConsultationsFor` filtra `WHERE c.requester_id = ?`; `getConsultationDetail` aplica visibility check; verify M2.3 cobre | repository.ts, verify.ts |
| Stack trace vaza em produção | `toResponse()` retorna apenas `{error, message, details?}` — nunca a exception nativa | errors.ts |
| Conteúdo clínico em logs | Errors retornam mensagens genéricas; raw da IA fica server-only (nunca eco) | errors.ts, uploads/validate/route.ts |
| CORS aberto | Same-origin only (sem `Access-Control-Allow-Origin: *`); cookie `SameSite=Lax` bloqueia cross-site | (não-configuração intencional) |
| Open redirect pós-login (`?next=`) | `safeNext()` rejeita `//host`, `/\`, esquemas externos | [login/page.tsx](../src/app/(auth)/login/page.tsx) |

### D — Denial of Service
| Risco | Mitigação | Onde |
|---|---|---|
| Spam de cadastro / login | Rate limit per-IP (`LIMITS.register`, `LIMITS.login`) | rate-limit.ts |
| Upload abusando do classifier externo | Tamanho cap (`UPLOAD_MAX_BYTES=10MB`); MIME allowlist; provider tem timeout (`AI_TIMEOUT_MS`) | uploads.ts, validate/route.ts |
| SSE leak de conexão | Heartbeat 15s + cleanup hoisted (`unsubscribe`/`clearInterval` em `cancel()`); event-bus snapshot avoids mid-iteration mutation | events/route.ts, event-bus.ts |
| DB write contention | better-sqlite3 WAL + serialized writer; transações `.immediate()` em transições críticas | db.ts, repository.ts |
| Orphan staging blobs | `pruneStagingOrphans()` no boot remove >24h | uploads.ts, db.ts |

### E — Elevation of Privilege
| Risco | Mitigação | Onde |
|---|---|---|
| Solicitante chama rota de Especialista | `requireRole('ESPECIALISTA')` em handlers; verify M1.3 cobre conceitualmente | auth.ts |
| Especialista registra parecer em consulta de outro Esp | `assignee_id` check **dentro da transação**; `not_assignee` lançado | repository.ts `createParecerAndClose` |
| Race condition na atribuição (TOCTOU) | `transitionStatus(expectedFromStatus='PENDENTE', expectedAssigneeId='none')` revalida pré-condições dentro da `db.transaction().immediate()` | repository.ts, verify M4.TOCTOU |
| Cookie roubado dá acesso indefinido | TTL JWT 8h (env `JWT_TTL`); refresh rotation não implementado no MVP | auth.ts, README §5 |

---

## 3. OWASP Top 10 (2021) — matriz inline

| ID | Categoria | Status | Evidência |
|---|---|---|---|
| A01 | Broken Access Control | mitigado | `requireRole` + ownership re-check em transição |
| A02 | Cryptographic Failures | mitigado | bcryptjs(12), HS256 com `JWT_SECRET` (32+ chars exigido), HMAC sidecar |
| A03 | Injection | mitigado | Prepared statements em 100% das queries; Zod em todos os DTOs |
| A04 | Insecure Design | mitigado | ADRs registram trade-offs; estado em máquina explícita; SOT do veredito IA (ADR-0003) |
| A05 | Security Misconfiguration | mitigado | CSP + X-Frame-Options + X-Content-Type-Options + Referrer-Policy + Permissions-Policy no [next.config.mjs](../next.config.mjs) |
| A06 | Vulnerable Components | parcial | `pnpm.onlyBuiltDependencies` permite só `better-sqlite3`; `pnpm audit` não automatizado |
| A07 | Identification & Auth Failures | mitigado | Rate-limit, bcrypt, mensagens genéricas, SameSite cookie |
| A08 | Software & Data Integrity Failures | mitigado | HMAC + sha256 do upload (uploads.ts); CHECK constraints |
| A09 | Security Logging & Monitoring | parcial | `status_events`, `ai_validations.raw_response_json` cobrem auditoria de domínio; falta agregador (Loki/Sentry) |
| A10 | Server-Side Request Forgery | mitigado | Sem upload por URL; classifier adapters chamam hosts hardcoded (`api.openai.com`, `api-inference.huggingface.co`) |

---

## 4. Limitações conhecidas (delta para produção)

1. **Verificação de identidade do Especialista** — MVP confia auto-declaração;
   produção exige validação de CRM/CRO/CRM-OD via API do respectivo conselho,
   ou invite-token gerado por administrador.
2. **Refresh-token rotation** — JWT atualmente expira em 8h e não há renovação
   sem novo login. Refresh-token armazenado server-side + blacklist seria o
   próximo passo.
3. **Antivírus do upload** — apenas MIME + tamanho check. Em produção,
   pipeline com ClamAV / Defender (síncrono) ou scanner serverless
   (assíncrono) seria adicionado entre `stageUpload` e `promoteStaged`.
4. **Encryption at rest** — better-sqlite3 não é criptografado por default.
   Produção usaria SQLCipher OU PostgreSQL com TDE OU bloco-cripto de
   sistema operacional (LUKS).
5. **Encryption in transit** — TLS é responsabilidade do reverse proxy
   (Nginx/Cloudflare). HSTS comentado no `next.config.mjs` para não corromper
   o cache HSTS do navegador em dev local.
6. **Audit log agregado** — eventos in-app são gravados em SQL; produção
   espelharia para um SIEM via OpenTelemetry.
7. **`pnpm audit`** — não roda no CI atual. Próximo passo: gate de PR.
8. **CSRF token explícito** — atualmente o `SameSite=Lax` é a única barreira.
   Para POSTs cross-origin futuros (ex: API pública), CSRF token na resposta
   de /me e validado em rotas mutantes.
9. **Multi-tenancy** — `tenant_id` ausente em todas as tabelas; produção em
   múltiplas UBSs precisaria de coluna e índice por tenant + RLS-equivalente
   na camada de repositório.
10. **LGPD — direito de esquecimento** — não há endpoint para remover dados
    de um paciente. Produção precisa de retention policy + delete cascade
    auditável.

---

## 5. Pontos abertos / follow-ups (FUP)

| ID | Item | Prioridade |
|---|---|---|
| FUP-1 | `pnpm audit` no GitHub Actions com fail-on-high | alta |
| FUP-2 | ClamAV stub na pipeline de upload | alta |
| FUP-3 | Sentry/OTel para erros + traces | média |
| FUP-4 | Refresh-token rotation | média |
| FUP-5 | CSP com nonce em vez de `'unsafe-inline'` (pipeline MUI nonce) | média |
| FUP-6 | Tenant isolation | baixa (não-MVP) |
| FUP-7 | LGPD endpoint de esquecimento + retention | alta-para-prod |
