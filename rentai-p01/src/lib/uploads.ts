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

function getSigningSecret(): Buffer {
  return Buffer.from(
    process.env.JWT_SECRET || 'dev-secret-change-me-min-32-characters-long',
  );
}

function signMeta(input: {
  key: string;
  sha256: string;
  score: number;
  threshold: number;
  provider: string;
  providerVersion: string;
}): string {
  const payload = [
    input.key,
    input.sha256,
    input.score.toFixed(6),
    input.threshold.toFixed(6),
    input.provider,
    input.providerVersion,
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
    signature: signMeta({
      key,
      sha256,
      score: validation.score,
      threshold: validation.threshold,
      provider: validation.provider,
      providerVersion: validation.providerVersion,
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

  const expected = signMeta({
    key,
    sha256: meta.sha256,
    score: meta.score,
    threshold: meta.threshold,
    provider: meta.provider,
    providerVersion: meta.providerVersion,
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
    },
  };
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
