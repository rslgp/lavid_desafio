// =============================================================================
// validateUpload — service core for POST /api/uploads/validate
// -----------------------------------------------------------------------------
// Persona: Principal Engineer (L7/L8).
//   - Trade-off explícito: extraímos o miolo do route handler para um service
//     puro. Custo: 1 nível de indireção. Ganho: cada cenário de
//     docs/bdd/ai-validation.feature vira fitness function executável sem
//     bootar Next.js; o handler vira código de I/O (auth + parse + mapping).
//   - Failure modes catalogados em ServiceResult / ApiError (throw):
//       1. unsupported_media     — MIME declarado fora do allowlist
//       2. unsupported_media     — magic-byte sniff diverge do MIME (CWE-345/434)
//       3. file_too_large        — bytes > MAX_BYTES
//       4. ai_unavailable        — classifier lançou ProviderError / Timeout
//       5. ai_unavailable        — score NaN / fora de [0..1] (DESAFIO §2.4
//                                 exige score real na mensagem de rejeição)
//       6. ServiceResult kind=rejected — score < threshold
//       7. ServiceResult kind=accepted — score >= threshold, sidecar criado
//
// DESAFIO §2.4 hooks:
//   - O sidecar HMAC carrega o `validatedAt` capturado no instante exato em
//     que o classifier retornou, NÃO no momento de criação da consulta.
//   - Em rejeição, NÃO chamamos stageUpload — o storage não suja.
//   - Em aceite, persistimos score+provider+threshold+validatedAt via sidecar
//     assinado (ADR-0003 SOT).
// =============================================================================
import {
  ALLOWED_MIMES,
  MAX_BYTES,
  sniffMime,
  stageUpload,
  type StagedUpload,
} from '@/lib/uploads';
import { getClassifier, getThreshold } from '@/lib/ai/factory';
import {
  ClassifierProviderError,
  ClassifierTimeoutError,
} from '@/lib/ai/classifier-port';
import { ERR } from '@/lib/errors';

export interface AcceptedResult {
  kind: 'accepted';
  body: {
    accepted: true;
    score: number;
    threshold: number;
    provider: string;
    providerVersion: string;
    uploadKey: string;
    filename: string;
    mime: string;
    sizeBytes: number;
    sha256: string;
  };
  staged: StagedUpload;
  validatedAt: string;
}

export interface RejectedResult {
  kind: 'rejected';
  body: {
    accepted: false;
    score: number;
    threshold: number;
    provider: string;
    providerVersion: string;
    message: string;
  };
}

export type ServiceResult = AcceptedResult | RejectedResult;

/**
 * Core of the upload-validation pipeline. The HTTP handler is responsible for
 * (a) auth, (b) rate-limit, and (c) extracting the `file` from multipart;
 * everything from MIME validation onward lives here so the rules are testable
 * without a running Next.js server.
 *
 * Throws `ApiError` for any *guard* or *provider* failure (the route maps it
 * via `toResponse`). Returns a discriminated union for the score path so the
 * caller can distinguish "accepted, stage created" from "rejected, no stage".
 */
export async function validateUpload(file: File): Promise<ServiceResult> {
  // ─── Guards ────────────────────────────────────────────────────────────
  if (!ALLOWED_MIMES.has(file.type)) throw ERR.unsupportedMedia();
  if (file.size > MAX_BYTES) throw ERR.fileTooLarge();

  const bytes = Buffer.from(await file.arrayBuffer());

  // CWE-345 / CWE-434 — file.type is browser-supplied and trivially
  // spoofable. Verify the magic bytes match one of the allowlisted media
  // types before any byte is staged or sent to the AI provider.
  const sniffed = sniffMime(bytes);
  if (!sniffed || !ALLOWED_MIMES.has(sniffed) || sniffed !== file.type) {
    throw ERR.unsupportedMedia();
  }

  // ─── Classify (single source of the score) ─────────────────────────────
  const classifier = getClassifier();
  const threshold = getThreshold();
  let result;
  try {
    result = await classifier.classify({
      bytes,
      mime: file.type as 'application/pdf' | 'image/png' | 'image/jpeg',
      filename: file.name,
    });
  } catch (e) {
    if (e instanceof ClassifierTimeoutError || e instanceof ClassifierProviderError) {
      throw ERR.aiUnavailable();
    }
    throw e;
  }

  // Capture the verdict timestamp at the *exact* moment the classifier
  // returned. DESAFIO §2.4 requires the timestamp of the validation to be
  // persisted; threading it through the sidecar guarantees the row in
  // ai_validations reflects when the AI actually rendered the verdict,
  // not when the consultation was eventually created.
  const validatedAt = new Date().toISOString();

  // DESAFIO §2.4 — rejection must display the score. NaN / Infinity /
  // out-of-range scores can't satisfy that contract, so we surface the
  // upstream as unavailable instead — the user gets a stable 503 they
  // can retry, the audit trail records a provider failure, and no row
  // with a poisoned score lands in ai_validations.
  if (!Number.isFinite(result.score) || result.score < 0 || result.score > 1) {
    throw ERR.aiUnavailable();
  }

  // ─── Branch on score ───────────────────────────────────────────────────
  const accepted = result.score >= threshold;
  if (!accepted) {
    return {
      kind: 'rejected',
      body: {
        accepted: false,
        score: result.score,
        threshold,
        provider: result.provider,
        providerVersion: result.providerVersion,
        message: `Documento rejeitado: confiança ${result.score.toFixed(2)} abaixo do limiar ${threshold.toFixed(2)}.`,
      },
    };
  }

  const staged = await stageUpload(bytes, file.name, file.type, {
    score: result.score,
    threshold,
    provider: result.provider,
    providerVersion: result.providerVersion,
    raw: result.raw,
    validatedAt,
  });

  return {
    kind: 'accepted',
    body: {
      accepted: true,
      score: result.score,
      threshold,
      provider: result.provider,
      providerVersion: result.providerVersion,
      uploadKey: staged.key,
      filename: staged.filename,
      mime: staged.mime,
      sizeBytes: staged.sizeBytes,
      sha256: staged.sha256,
    },
    staged,
    validatedAt,
  };
}
