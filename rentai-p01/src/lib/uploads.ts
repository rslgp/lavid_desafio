// Disk-backed upload pipeline.
//
// Two directories, two lifecycles:
//   uploads/staging/      — short-lived; blob + signed meta sidecar; TTL-pruned.
//   uploads/attachments/  — owned by a consultation; permanent.
//
// Why a signed meta sidecar: the validation result (score, threshold,
// provider) is signed with JWT_SECRET at /uploads/validate time. The
// /consultations create endpoint verifies the signature and persists the
// exact score the user saw in the dropzone — no re-classification, which
// would diverge on non-deterministic providers. See ADR-0003.
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';

const ROOT = path.resolve(process.cwd(), process.env.UPLOAD_DIR || './uploads');
export const STAGING_DIR = path.join(ROOT, 'staging');
export const ATTACHMENT_DIR = path.join(ROOT, 'attachments');
export const MAX_BYTES = Number(process.env.UPLOAD_MAX_BYTES || 10 * 1024 * 1024);
export const ORPHAN_TTL_MS = Number(process.env.UPLOAD_ORPHAN_TTL_MS || 24 * 60 * 60 * 1000);

export const ALLOWED_MIMES = new Set<string>([
  'application/pdf',
  'image/png',
  'image/jpeg',
]);

/**
 * Magic-byte sniff for the three allowlisted media types. Returns the
 * canonical MIME on match, or null if the bytes do not start with a
 * known signature. CWE-345 / CWE-434 defense: never trust the
 * browser-supplied `file.type`.
 *
 * Signatures:
 *   %PDF-                       → application/pdf  (PDF 1.x / 2.x)
 *   89 50 4E 47 0D 0A 1A 0A     → image/png        (RFC 2083)
 *   FF D8 FF                    → image/jpeg       (JFIF / EXIF / SPIFF)
 */
export function sniffMime(bytes: Buffer): string | null {
  if (bytes.length < 4) return null;
  if (bytes.length >= 5 && bytes.subarray(0, 5).toString('latin1') === '%PDF-') {
    return 'application/pdf';
  }
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 &&
    bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a
  ) {
    return 'image/png';
  }
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }
  return null;
}

let ensured = false;
async function ensureDirs(): Promise<void> {
  if (ensured) return;
  await fs.mkdir(STAGING_DIR, { recursive: true });
  await fs.mkdir(ATTACHMENT_DIR, { recursive: true });
  ensured = true;
}

export interface SignedValidation {
  score: number;
  threshold: number;
  provider: string;
  providerVersion: string;
  raw: unknown;
  // ISO-8601 instant the AI provider returned its verdict. Captured at the
  // /uploads/validate moment (not at consultation create), so the audit
  // trail records WHEN the AI actually ran — not when the user clicked
  // submit, which can be minutes/hours later. DESAFIO §2.4 ("timestamp"
  // as part of the validation result).
  validatedAt: string;
}

export interface StagedUpload {
  key: string;
  filename: string;
  mime: string;
  sizeBytes: number;
  sha256: string;
}

interface StagedMeta extends SignedValidation {
  filename: string;
  mime: string;
  sizeBytes: number;
  sha256: string;
  storedAt: string;
  signature: string;
}

function safeName(name: string): string {
  return name.replace(/[^a-zA-Z0-9_.-]/g, '_').slice(0, 80);
}

function stagingBlob(key: string, filename: string): string {
  return path.join(STAGING_DIR, `${key}-${safeName(filename)}`);
}

function stagingMeta(key: string): string {
  return path.join(STAGING_DIR, `${key}.meta.json`);
}

function attachmentBlob(consultationId: string, filename: string): string {
  return path.join(ATTACHMENT_DIR, `${consultationId}-${safeName(filename)}`);
}

// Defense-in-depth twin of the same guard in src/lib/auth.ts. Without a
// real JWT_SECRET an attacker who knows the public dev fallback can mint
// a sidecar with any score they want, bypassing the entire AI validation
// gate (the headline feature). Fail closed at module load in production
// so a misconfigured deploy crashes loudly instead of silently accepting
// forged sidecars. CWE-798.
//
// Exception: NEXT_PHASE=phase-production-build means Next is importing
// every route during `next build` with NODE_ENV=production and no .env
// loaded (platform secrets arrive at runtime). Refusing here would
// permanently break `pnpm build`; the real production check still fires
// the first time a route handler is invoked, since the secret is read
// fresh by getSigningSecret() at call time.
const SIGNING_RAW = process.env.JWT_SECRET;
const IS_BUILD_PHASE = process.env.NEXT_PHASE === 'phase-production-build';
if (
  !SIGNING_RAW &&
  process.env.NODE_ENV === 'production' &&
  !IS_BUILD_PHASE
) {
  throw new Error('JWT_SECRET is required in production (uploads HMAC).');
}
function getSigningSecret(): Buffer {
  // Re-read env at call time. In the build-phase exception above we may
  // have started without a secret; by the time a request actually flows
  // through stageUpload/promoteStaged, the platform has injected it.
  const live = process.env.JWT_SECRET || 'dev-secret-change-me-min-32-characters-long';
  return Buffer.from(live);
}

function signMeta(input: {
  key: string;
  sha256: string;
  score: number;
  threshold: number;
  provider: string;
  providerVersion: string;
  validatedAt: string;
}): string {
  // validatedAt is included in the signed payload so an attacker who
  // could read the staging dir cannot rewrite the timestamp without
  // invalidating the HMAC. Persona: secure_design_principles.assume_breach.
  const payload = [
    input.key,
    input.sha256,
    input.score.toFixed(6),
    input.threshold.toFixed(6),
    input.provider,
    input.providerVersion,
    input.validatedAt,
  ].join('|');
  return crypto.createHmac('sha256', getSigningSecret()).update(payload).digest('hex');
}

export async function stageUpload(
  bytes: Buffer,
  filename: string,
  mime: string,
  validation: SignedValidation,
): Promise<StagedUpload> {
  await ensureDirs();
  const key = crypto.randomBytes(16).toString('hex');
  const sha256 = crypto.createHash('sha256').update(bytes).digest('hex');
  const safeFilename = safeName(filename);
  await fs.writeFile(stagingBlob(key, filename), bytes);

  const meta: StagedMeta = {
    filename: safeFilename,
    mime,
    sizeBytes: bytes.length,
    sha256,
    storedAt: new Date().toISOString(),
    score: validation.score,
    threshold: validation.threshold,
    provider: validation.provider,
    providerVersion: validation.providerVersion,
    raw: validation.raw,
    validatedAt: validation.validatedAt,
    signature: signMeta({
      key,
      sha256,
      score: validation.score,
      threshold: validation.threshold,
      provider: validation.provider,
      providerVersion: validation.providerVersion,
      validatedAt: validation.validatedAt,
    }),
  };
  await fs.writeFile(stagingMeta(key), JSON.stringify(meta), 'utf8');
  return { key, filename: safeFilename, mime, sizeBytes: bytes.length, sha256 };
}

export interface PromotedAttachment {
  filename: string;
  mime: string;
  sizeBytes: number;
  sha256: string;
  storagePath: string;
  validation: SignedValidation;
}

/**
 * Verify the staged upload, move the blob into permanent storage, and
 * remove the meta sidecar so the same key cannot be replayed. Returns
 * null if the key is missing, the signature is invalid, or the blob
 * hash has drifted.
 */
export async function promoteStaged(
  key: string,
  consultationId: string,
): Promise<PromotedAttachment | null> {
  if (!/^[0-9a-f]{32}$/i.test(key)) return null;
  let metaText: string;
  try {
    metaText = await fs.readFile(stagingMeta(key), 'utf8');
  } catch {
    return null;
  }
  let meta: StagedMeta;
  try {
    meta = JSON.parse(metaText) as StagedMeta;
  } catch {
    return null;
  }

  // validatedAt is part of the signed payload (BB-016). Sidecars from
  // before this change lack it and will fail verification cleanly — the
  // user re-uploads. Staging TTL is 24h so the transitional window
  // closes by itself; no migration needed.
  if (typeof meta.validatedAt !== 'string') return null;
  const expected = signMeta({
    key,
    sha256: meta.sha256,
    score: meta.score,
    threshold: meta.threshold,
    provider: meta.provider,
    providerVersion: meta.providerVersion,
    validatedAt: meta.validatedAt,
  });
  const a = Buffer.from(meta.signature, 'hex');
  const b = Buffer.from(expected, 'hex');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;

  const srcBlob = stagingBlob(key, meta.filename);
  let bytes: Buffer;
  try {
    bytes = await fs.readFile(srcBlob);
  } catch {
    return null;
  }
  const actualSha = crypto.createHash('sha256').update(bytes).digest('hex');
  if (actualSha !== meta.sha256) return null;

  const dstBlob = attachmentBlob(consultationId, meta.filename);
  await fs.rename(srcBlob, dstBlob).catch(async (err: NodeJS.ErrnoException) => {
    if (err.code === 'EXDEV') {
      // Cross-device rename — fall back to copy+unlink.
      await fs.copyFile(srcBlob, dstBlob);
      await fs.rm(srcBlob, { force: true });
    } else {
      throw err;
    }
  });
  await fs.rm(stagingMeta(key), { force: true });

  return {
    filename: meta.filename,
    mime: meta.mime,
    sizeBytes: meta.sizeBytes,
    sha256: meta.sha256,
    storagePath: dstBlob,
    validation: {
      score: meta.score,
      threshold: meta.threshold,
      provider: meta.provider,
      providerVersion: meta.providerVersion,
      raw: meta.raw,
      validatedAt: meta.validatedAt,
    },
  };
}

/**
 * Roll back a promoted attachment when the surrounding consultation
 * create fails after the blob has already been moved into permanent
 * storage. Guarded so a misuse can't wipe arbitrary paths: we only
 * touch files that sit inside ATTACHMENT_DIR.
 */
export async function discardAttachment(storagePath: string): Promise<void> {
  const resolved = path.resolve(storagePath);
  const root = path.resolve(ATTACHMENT_DIR);
  const rel = path.relative(root, resolved);
  if (rel.startsWith('..') || path.isAbsolute(rel)) return;
  await fs.rm(resolved, { force: true });
}

/**
 * Boot-time housekeeping for the staging directory only. Removes blobs
 * and sidecars older than ORPHAN_TTL_MS. The attachments directory is
 * never pruned — its lifecycle follows the consultation row.
 */
export async function pruneStagingOrphans(
  now: number = Date.now(),
): Promise<{ removed: number }> {
  await ensureDirs();
  let removed = 0;
  let entries: string[];
  try {
    entries = await fs.readdir(STAGING_DIR);
  } catch {
    return { removed };
  }
  for (const entry of entries) {
    const full = path.join(STAGING_DIR, entry);
    let stat;
    try {
      stat = await fs.stat(full);
    } catch {
      continue;
    }
    if (now - stat.mtimeMs > ORPHAN_TTL_MS) {
      await fs.rm(full, { force: true });
      removed += 1;
    }
  }
  return { removed };
}
