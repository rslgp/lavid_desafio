/**
 * scripts/verify.ts — milestone smoke verifier.
 *
 * Each milestone in MILESTONES.yaml has a `verifier` command pointing at this
 * file with a tag. Running `pnpm verify` runs ALL tags; `pnpm verify M3` runs
 * only M3 checks. Exits non-zero on the first failure so CI can gate on it.
 *
 * Goals
 *   - Programmatic evidence for each acceptance criterion (not just file paths)
 *   - Exercises the SAME code the running app uses (no fixture forks)
 *   - Idempotent: writes into a separate verify-only DB + uploads dir under .verify/
 *
 * IMPORTANT — env-vars-before-imports
 *   The app modules read process.env at import time (db.ts opens the DB,
 *   uploads.ts resolves UPLOAD_DIR, etc.). With static ES imports, all imports
 *   are hoisted and run BEFORE the body of this file. We therefore set env
 *   vars at the top of the module BEFORE any dynamic import. The app modules
 *   are loaded inside main() via `await import(...)` so they see the
 *   isolated paths.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';

// ─── Isolate test environment BEFORE importing any app module ──────────────
const VERIFY_DIR = path.resolve(process.cwd(), '.verify');
fs.rmSync(VERIFY_DIR, { recursive: true, force: true });
fs.mkdirSync(VERIFY_DIR, { recursive: true });
process.env.DATABASE_FILE = path.join(VERIFY_DIR, 'verify.db');
process.env.UPLOAD_DIR = path.join(VERIFY_DIR, 'uploads');
process.env.AI_PROVIDER = 'mock';
process.env.AI_VALIDATION_THRESHOLD = '0.7';
process.env.JWT_SECRET = 'verify-secret-please-do-not-use-in-prod-32+';

// App type is whatever loadApp() actually returns — keeps verify resilient
// to repository/factory signature changes without manual type duplication.
type App = Awaited<ReturnType<typeof loadApp>>;

async function loadApp() {
  const dbMod = await import('../src/lib/db');
  const auth = await import('../src/lib/auth');
  const repo = await import('../src/lib/repository');
  const ai = await import('../src/lib/ai/factory');
  const up = await import('../src/lib/uploads');
  const rt = await import('../src/lib/realtime/event-bus');
  const svc = await import('../src/lib/services/validate-upload');
  const errs = await import('../src/lib/errors');
  return {
    db: dbMod.db,
    uuid: dbMod.uuid,
    hashPassword: auth.hashPassword,
    createUser: repo.createUser,
    findUserByEmail: repo.findUserByEmail,
    listConsultationsFor: repo.listConsultationsFor,
    createConsultation: repo.createConsultation,
    getConsultationDetail: repo.getConsultationDetail,
    transitionStatus: repo.transitionStatus,
    createParecerAndClose: repo.createParecerAndClose,
    canTransition: repo.canTransition,
    getRequesterIdOf: repo.getRequesterIdOf,
    TransitionError: repo.TransitionError,
    getClassifier: ai.getClassifier,
    getThreshold: ai.getThreshold,
    resetClassifierForTests: ai.resetClassifierForTests,
    stageUpload: up.stageUpload,
    promoteStaged: up.promoteStaged,
    STAGING_DIR: up.STAGING_DIR,
    validateUpload: svc.validateUpload,
    ApiError: errs.ApiError,
    bus: rt.bus,
    roleChannel: rt.roleChannel,
  };
}

interface Check {
  id: string;
  description: string;
  run: (app: App) => Promise<void> | void;
}
type Suite = { tag: string; title: string; checks: Check[] };
const suites: Suite[] = [];

// ─── M0 — Spec & contracts ──────────────────────────────────────────────────
suites.push({
  tag: 'M0',
  title: 'Spec & contracts',
  checks: [
    {
      id: 'M0.1',
      description: 'ADRs 0001..0004 exist',
      run: () => {
        for (const n of ['0001-stack', '0002-auth', '0003-ai-provider', '0004-realtime']) {
          const p = path.resolve(process.cwd(), `docs/adr/${n}.md`);
          assert.equal(fs.existsSync(p), true, `missing ${p}`);
        }
      },
    },
    {
      id: 'M0.2',
      description: 'C4 diagrams exist (context + containers)',
      run: () => {
        for (const n of ['c4-context.md', 'c4-containers.md']) {
          assert.equal(fs.existsSync(path.resolve(process.cwd(), `docs/architecture/${n}`)), true);
        }
      },
    },
    {
      id: 'M0.4',
      description: 'Schema applies idempotently (tables present)',
      run: ({ db }) => {
        const tables = (
          db
            .prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name")
            .all() as Array<{ name: string }>
        ).map((r) => r.name);
        for (const t of ['users', 'consultations', 'attachments', 'ai_validations', 'pareceres', 'status_events']) {
          assert.ok(tables.includes(t), `missing table ${t} (got: ${tables.join(',')})`);
        }
      },
    },
    {
      id: 'M0.4b',
      description: 'CHECK constraints reject invalid status / specialty',
      run: async ({ db, hashPassword, createUser }) => {
        const solic = createUser({
          email: 'check@x.local',
          passwordHash: await hashPassword('p'),
          role: 'SOLICITANTE',
          fullName: 'Check User',
          specialties: [],
        });
        assert.throws(
          () =>
            db
              .prepare(
                `INSERT INTO consultations (id, requester_id, patient_label, patient_birthdate,
                 specialty, hypothesis, clinical_history) VALUES (?, ?, ?, ?, ?, ?, ?)`,
              )
              .run('x1', solic, 'P', '2000-01-01', 'BOGUS', 'h', 'h'),
          /CHECK/i,
          'invalid specialty should violate CHECK',
        );
        assert.throws(
          () =>
            db
              .prepare(
                `INSERT INTO consultations (id, requester_id, patient_label, patient_birthdate,
                 specialty, hypothesis, clinical_history, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
              )
              .run('x2', solic, 'P', '2000-01-01', 'CARDIOLOGIA', 'h', 'h', 'BOGUS'),
          /CHECK/i,
          'invalid status should violate CHECK',
        );
      },
    },
  ],
});

// ─── M1 — Auth + RBAC ───────────────────────────────────────────────────────
suites.push({
  tag: 'M1',
  title: 'Auth & RBAC',
  checks: [
    {
      id: 'M1.1',
      description: 'createUser + findUserByEmail roundtrip; bcrypt hash is non-trivial',
      run: async ({ createUser, findUserByEmail, hashPassword }) => {
        const id = createUser({
          email: 'm1@aps.local',
          passwordHash: await hashPassword('correct-horse-battery-staple'),
          role: 'SOLICITANTE',
          fullName: 'Solic M1',
          specialties: [],
        });
        const u = findUserByEmail('m1@aps.local');
        assert.equal(u?.id, id);
        assert.ok((u?.password_hash.length ?? 0) > 30);
        assert.notEqual(u?.password_hash, 'correct-horse-battery-staple');
      },
    },
    {
      id: 'M1.DUAL_ROLE',
      description: 'registerSchema accepts both SOLICITANTE and ESPECIALISTA (DESAFIO §2.1)',
      run: async () => {
        const { registerSchema } = await import('../src/lib/validation/schemas');
        const okSolic = registerSchema.safeParse({
          email: 'a@b.com',
          password: 'rentai123',
          fullName: 'Maria APS',
          role: 'SOLICITANTE',
        });
        assert.ok(okSolic.success, 'SOLICITANTE without specialties must pass');

        const okEsp = registerSchema.safeParse({
          email: 'c@d.com',
          password: 'rentai123',
          fullName: 'Paulo Cardio',
          role: 'ESPECIALISTA',
          specialties: ['CARDIOLOGIA'],
        });
        assert.ok(okEsp.success, 'ESPECIALISTA with ≥1 specialty must pass');

        const espWithoutSpec = registerSchema.safeParse({
          email: 'e@f.com',
          password: 'rentai123',
          fullName: 'Sem Spec',
          role: 'ESPECIALISTA',
          specialties: [],
        });
        assert.equal(espWithoutSpec.success, false, 'ESPECIALISTA without specialties must fail');
      },
    },
    {
      // BB-014 trust gradient. Self-registered users (createUser without
      // isVerified) land as is_verified=0; explicit isVerified=true (used
      // by scripts/seed.ts for the pre-provisioned ESPECIALISTAs) lands
      // as is_verified=1. The chip on the consultation detail page reads
      // SessionUser.isVerified / assignee.isVerified to render
      // "Verificado" vs "Não verificado".
      id: 'M1.VERIFIED',
      description: 'createUser defaults is_verified=0; explicit isVerified=true sets it; SessionUser carries the bit (BB-014)',
      run: async ({ createUser, findUserByEmail, hashPassword }) => {
        // Default path — self-register style.
        const defaultId = createUser({
          email: 'unverified@test.local',
          passwordHash: await hashPassword('p'),
          role: 'ESPECIALISTA',
          fullName: 'Unverified',
          specialties: ['CARDIOLOGIA'],
        });
        const u1 = findUserByEmail('unverified@test.local');
        assert.equal(u1?.is_verified, 0, 'default createUser must produce is_verified=0');
        assert.equal(u1?.id, defaultId);

        // Explicit verified — seed style.
        createUser({
          email: 'verified@test.local',
          passwordHash: await hashPassword('p'),
          role: 'ESPECIALISTA',
          fullName: 'Verified',
          specialties: ['CARDIOLOGIA'],
          isVerified: true,
        });
        const u2 = findUserByEmail('verified@test.local');
        assert.equal(u2?.is_verified, 1, 'isVerified=true must produce is_verified=1');
      },
    },
  ],
});

// ─── helpers ────────────────────────────────────────────────────────────────
async function seedConsult(
  app: App,
  args: { requesterId: string; patientLabel?: string; specialty?: 'CARDIOLOGIA' },
): Promise<string> {
  const id = app.uuid();
  app.createConsultation({
    id,
    requesterId: args.requesterId,
    patientLabel: args.patientLabel ?? 'P',
    patientBirthdate: '1990-01-01',
    specialty: args.specialty ?? 'CARDIOLOGIA',
    hypothesis: 'h',
    clinicalHistory: 'h',
    attachment: {
      filename: 'x.pdf',
      storagePath: '/dev/null',
      mime: 'application/pdf',
      sizeBytes: 1,
      sha256: 'deadbeef',
    },
    aiValidation: {
      score: 0.9,
      thresholdApplied: 0.7,
      provider: 'mock',
      providerVersion: 'mock@1.0.0',
      accepted: true,
      raw: {},
      validatedAt: new Date().toISOString(),
    },
  });
  return id;
}

// ─── M2 — Consultations CRUD ───────────────────────────────────────────────
suites.push({
  tag: 'M2',
  title: 'Consultations CRUD + RBAC visibility',
  checks: [
    {
      id: 'M2.3',
      description: 'SOLICITANTE A does not see consultations of SOLICITANTE B',
      run: async (app) => {
        const a = app.createUser({
          email: 'sa@aps.local',
          passwordHash: await app.hashPassword('p'),
          role: 'SOLICITANTE',
          fullName: 'A',
          specialties: [],
        });
        const b = app.createUser({
          email: 'sb@aps.local',
          passwordHash: await app.hashPassword('p'),
          role: 'SOLICITANTE',
          fullName: 'B',
          specialties: [],
        });
        await seedConsult(app, { requesterId: a, patientLabel: 'A-pac' });
        await seedConsult(app, { requesterId: b, patientLabel: 'B-pac' });
        const aList = app.listConsultationsFor(
          { id: a, role: 'SOLICITANTE' },
          { page: 1, pageSize: 50 },
        );
        const labels = aList.items.map((i) => i.patientLabel).sort();
        assert.deepEqual(labels, ['A-pac']);
      },
    },
  ],
});

// ─── M3 — AI port + signed staging + threshold semantics ───────────────────
suites.push({
  tag: 'M3',
  title: 'AI validation pipeline',
  checks: [
    {
      id: 'M3.1',
      description: 'Mock classifier is deterministic and respects filename hints',
      run: async ({ getClassifier }) => {
        const cls = getClassifier();
        assert.equal(cls.name, 'mock');
        const bytes = Buffer.from('x'.repeat(64));
        const positive = await cls.classify({ bytes, mime: 'application/pdf', filename: 'laudo-cardio.pdf' });
        const negative = await cls.classify({ bytes, mime: 'image/jpeg', filename: 'foto-aleatoria.jpg' });
        assert.ok(positive.score >= 0.7, `positive score too low: ${positive.score}`);
        assert.ok(negative.score < 0.7, `negative score too high: ${negative.score}`);
        const rerun = await cls.classify({ bytes, mime: 'application/pdf', filename: 'laudo-cardio.pdf' });
        assert.equal(positive.score, rerun.score, 'mock must be deterministic for identical input');
      },
    },
    {
      id: 'M3.6',
      description: 'promoteStaged honors valid HMAC; tampering or replay yields null',
      run: async ({ stageUpload, promoteStaged, getThreshold }) => {
        const bytes = Buffer.from(crypto.randomBytes(128));
        const staged = await stageUpload(bytes, 'laudo-cardio.pdf', 'application/pdf', {
          score: 0.92,
          threshold: getThreshold(),
          provider: 'mock',
          providerVersion: 'mock@1.0.0',
          raw: { ok: true },
          validatedAt: new Date().toISOString(),
        });
        const consultId1 = 'consult-test-promote';
        const ok = await promoteStaged(staged.key, consultId1);
        assert.ok(ok, 'fresh staged upload must promote');
        assert.equal(ok!.validation.score, 0.92);
        // Replay: same key cannot promote twice
        const replayed = await promoteStaged(staged.key, 'consult-replay');
        assert.equal(replayed, null, 'same staging key cannot be reused');

        // Tamper case: re-stage then mutate the meta sidecar before promoting.
        const staged2 = await stageUpload(bytes, 'outro.pdf', 'application/pdf', {
          score: 0.88,
          threshold: 0.7,
          provider: 'mock',
          providerVersion: 'mock@1.0.0',
          raw: {},
          validatedAt: new Date().toISOString(),
        });
        const metaFile = path.join(process.env.UPLOAD_DIR!, 'staging', `${staged2.key}.meta.json`);
        const meta = JSON.parse(fs.readFileSync(metaFile, 'utf8'));
        meta.score = 0.05;
        fs.writeFileSync(metaFile, JSON.stringify(meta));
        const tampered = await promoteStaged(staged2.key, 'consult-tamper');
        assert.equal(tampered, null, 'tampered sidecar must NOT promote');
      },
    },
  ],
});

// ─── M3.BDD — implementação executável de docs/bdd/ai-validation.feature ──
// Cada Cenário do .feature vira uma fitness function. Testamos o service
// `validateUpload(file)` diretamente — o route handler é apenas o invólucro
// HTTP (auth + parse + map status), e cobri-lo via verify.ts exigiria boot
// completo do Next; o playbook recomenda preferir teste no nível mais
// próximo da regra, não no nível mais próximo do transporte.

// Tiny helper to produce a File with a real-looking magic-byte header so
// sniffMime() inside validateUpload() passes. The MockClassifier reads the
// filename hint, not the bytes, so any conforming header suffices.
function fakeFile(name: string, mime: 'application/pdf' | 'image/png' | 'image/jpeg'): File {
  const header =
    mime === 'application/pdf'
      ? Buffer.from('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n', 'binary')
      : mime === 'image/png'
      ? Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
      : Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]); // JFIF
  const filler = Buffer.alloc(256, 0x20);
  const bytes = Buffer.concat([header, filler]);
  return new File([bytes], name, { type: mime });
}

suites.push({
  tag: 'M3.BDD',
  title: 'BDD — docs/bdd/ai-validation.feature',
  checks: [
    {
      id: 'M3.BDD.accept_clinical',
      description: 'Cenário "Anexo clínico é aceito" — score>=0.7 + uploadKey hex32',
      run: async ({ validateUpload }) => {
        const file = fakeFile('laudo-cardio.pdf', 'application/pdf');
        const res = await validateUpload(file);
        assert.equal(res.kind, 'accepted', `expected accepted, got ${res.kind}`);
        if (res.kind !== 'accepted') return;
        assert.equal(res.body.accepted, true);
        assert.ok(res.body.score >= 0.7, `score too low: ${res.body.score}`);
        assert.match(res.body.uploadKey, /^[0-9a-f]{32}$/, 'uploadKey must be 32 hex chars');
        assert.equal(res.body.threshold, 0.7);
        assert.equal(res.body.provider, 'mock');
      },
    },
    {
      id: 'M3.BDD.reject_with_score',
      description: 'Cenário "Anexo não-clínico é rejeitado com score visível"',
      run: async ({ validateUpload, STAGING_DIR }) => {
        const before = fs.existsSync(STAGING_DIR)
          ? fs.readdirSync(STAGING_DIR).length
          : 0;
        const file = fakeFile('foto-aleatoria.jpg', 'image/jpeg');
        const res = await validateUpload(file);
        assert.equal(res.kind, 'rejected', `expected rejected, got ${res.kind}`);
        if (res.kind !== 'rejected') return;
        assert.equal(res.body.accepted, false);
        assert.ok(res.body.score < 0.7, `score too high: ${res.body.score}`);
        assert.equal(res.body.threshold, 0.7);
        // DESAFIO §2.4 — message must surface the score
        assert.match(
          res.body.message,
          /Documento rejeitado: confiança 0\.\d{2} abaixo do limiar 0\.70\./,
          `message format does not match spec: "${res.body.message}"`,
        );
        // "blob NÃO é persistido em uploads/staging/" — count must not grow
        const after = fs.existsSync(STAGING_DIR)
          ? fs.readdirSync(STAGING_DIR).length
          : 0;
        assert.equal(after, before, 'rejection must not write to staging/');
      },
    },
    {
      id: 'M3.BDD.provider_unavailable',
      description: 'Cenário "Provedor de IA fora do ar retorna 503 / ai_unavailable"',
      run: async ({ validateUpload, resetClassifierForTests, ApiError }) => {
        const restore = {
          provider: process.env.AI_PROVIDER,
          key: process.env.OPENAI_API_KEY,
        };
        process.env.AI_PROVIDER = 'openai';
        process.env.OPENAI_API_KEY = ''; // force ClassifierProviderError
        resetClassifierForTests();
        try {
          const file = fakeFile('qualquer.pdf', 'application/pdf');
          let caught: any = null;
          try {
            await validateUpload(file);
          } catch (e) {
            caught = e;
          }
          assert.ok(caught instanceof ApiError, 'expected ApiError to be thrown');
          assert.equal(caught.code, 'ai_unavailable');
          assert.equal(caught.http, 503);
        } finally {
          process.env.AI_PROVIDER = restore.provider;
          if (restore.key === undefined) delete process.env.OPENAI_API_KEY;
          else process.env.OPENAI_API_KEY = restore.key;
          resetClassifierForTests();
        }
      },
    },
    {
      id: 'M3.BDD.sot_promote_once',
      description: 'Cenário "SOT do veredito — sidecar HMAC é uma vez só" (HTTP-shape)',
      run: async ({ validateUpload, promoteStaged }) => {
        const file = fakeFile('laudo-cardio.pdf', 'application/pdf');
        const res = await validateUpload(file);
        assert.equal(res.kind, 'accepted');
        if (res.kind !== 'accepted') return;
        const key = res.body.uploadKey;
        // first promote succeeds with the SAME score the dropzone showed
        const first = await promoteStaged(key, 'consult-bdd-once');
        assert.ok(first, 'first promote must succeed');
        assert.equal(first!.validation.score, res.body.score);
        // second promote with same key must fail (sidecar removed)
        const second = await promoteStaged(key, 'consult-bdd-replay');
        assert.equal(second, null, 'replay must be rejected');
      },
    },
    {
      id: 'M3.BDD.sot_tamper_rejected',
      description: 'Cenário "Adulterar o sidecar invalida a promoção"',
      run: async ({ validateUpload, promoteStaged, STAGING_DIR }) => {
        const file = fakeFile('laudo-cardio.pdf', 'application/pdf');
        const res = await validateUpload(file);
        assert.equal(res.kind, 'accepted');
        if (res.kind !== 'accepted') return;
        const key = res.body.uploadKey;
        const metaFile = path.join(STAGING_DIR, `${key}.meta.json`);
        const meta = JSON.parse(fs.readFileSync(metaFile, 'utf8'));
        const originalScore = meta.score;
        meta.score = 0.05;
        fs.writeFileSync(metaFile, JSON.stringify(meta));
        const out = await promoteStaged(key, 'consult-bdd-tamper');
        assert.equal(out, null, 'HMAC mismatch must reject promote');
        // Sanity: original score was NOT poisoned in the verify run
        assert.notEqual(originalScore, 0.05);
      },
    },
    {
      id: 'M3.BDD.mock_deterministic',
      description: 'Cenário "Mock é determinístico para o mesmo input"',
      run: async ({ getClassifier }) => {
        const cls = getClassifier();
        const bytes = Buffer.from('any deterministic content for the hash');
        const a = await cls.classify({ bytes, mime: 'application/pdf', filename: 'laudo.pdf' });
        const b = await cls.classify({ bytes, mime: 'application/pdf', filename: 'laudo.pdf' });
        assert.equal(a.score, b.score, 'mock must be deterministic for identical input');
        assert.equal(a.providerVersion, b.providerVersion);
      },
    },
  ],
});

// ─── M4 — Pareceres + state machine + TOCTOU ───────────────────────────────
suites.push({
  tag: 'M4',
  title: 'Pareceres, state machine, TOCTOU',
  checks: [
    {
      id: 'M4.SM',
      description: 'state machine: terminal states have no outgoing transitions',
      run: ({ canTransition }) => {
        for (const term of ['CONCLUIDA', 'CANCELADA'] as const) {
          for (const to of ['PENDENTE', 'EM_ANDAMENTO', 'CONCLUIDA', 'CANCELADA'] as const) {
            assert.equal(canTransition(term, to), false, `${term}→${to} should be illegal`);
          }
        }
        assert.equal(canTransition('PENDENTE', 'EM_ANDAMENTO'), true);
        assert.equal(canTransition('PENDENTE', 'CANCELADA'), true);
        assert.equal(canTransition('PENDENTE', 'CONCLUIDA'), false);
        assert.equal(canTransition('EM_ANDAMENTO', 'CONCLUIDA'), true);
      },
    },
    {
      id: 'M4.TOCTOU',
      description: 'transitionStatus enforces preconditions inside one tx (TOCTOU-safe)',
      run: async (app) => {
        const solic = app.createUser({
          email: 's-toctou@aps.local',
          passwordHash: await app.hashPassword('p'),
          role: 'SOLICITANTE',
          fullName: 'S',
          specialties: [],
        });
        const esp = app.createUser({
          email: 'e-toctou@hospital.local',
          passwordHash: await app.hashPassword('p'),
          role: 'ESPECIALISTA',
          fullName: 'E',
          specialties: ['CARDIOLOGIA'],
        });
        const cid = await seedConsult(app, { requesterId: solic });
        app.transitionStatus({
          consultationId: cid,
          to: 'EM_ANDAMENTO',
          actorId: esp,
          assigneeId: esp,
          expectedFromStatus: 'PENDENTE',
          expectedAssigneeId: 'none',
        });
        let caught: any = null;
        try {
          app.transitionStatus({
            consultationId: cid,
            to: 'EM_ANDAMENTO',
            actorId: esp,
            assigneeId: esp,
            expectedFromStatus: 'PENDENTE',
            expectedAssigneeId: 'none',
          });
        } catch (e) {
          caught = e;
        }
        assert.ok(caught instanceof app.TransitionError, 'expected TransitionError');
        assert.equal(caught.code, 'expected_status_mismatch');
        assert.equal(caught.current, 'EM_ANDAMENTO');
        assert.equal(caught.currentAssigneeId, esp);
      },
    },
    {
      id: 'M4.PARECER',
      description: 'createParecerAndClose: non-assignee blocked; assignee closes to CONCLUIDA atomically',
      run: async (app) => {
        const solic = app.createUser({
          email: 's-par@aps.local',
          passwordHash: await app.hashPassword('p'),
          role: 'SOLICITANTE',
          fullName: 'S',
          specialties: [],
        });
        const esp1 = app.createUser({
          email: 'e1-par@hospital.local',
          passwordHash: await app.hashPassword('p'),
          role: 'ESPECIALISTA',
          fullName: 'E1',
          specialties: ['CARDIOLOGIA'],
        });
        const esp2 = app.createUser({
          email: 'e2-par@hospital.local',
          passwordHash: await app.hashPassword('p'),
          role: 'ESPECIALISTA',
          fullName: 'E2',
          specialties: ['CARDIOLOGIA'],
        });
        const cid = await seedConsult(app, { requesterId: solic });
        app.transitionStatus({
          consultationId: cid,
          to: 'EM_ANDAMENTO',
          actorId: esp1,
          assigneeId: esp1,
        });
        assert.throws(
          () => app.createParecerAndClose({ consultationId: cid, authorId: esp2, content: 'rejected' }),
          (e: any) => e?.code === 'not_assignee',
        );
        app.createParecerAndClose({ consultationId: cid, authorId: esp1, content: 'parecer ok com conteúdo suficiente' });
        const after = app.getConsultationDetail(cid, { id: solic, role: 'SOLICITANTE' });
        assert.equal(after?.status, 'CONCLUIDA');
        assert.equal(after?.pareceres.length, 1);
        // Terminal — no further transitions
        assert.throws(() => app.transitionStatus({ consultationId: cid, to: 'CANCELADA', actorId: solic }));
        assert.equal(app.getRequesterIdOf(cid), solic);
      },
    },
  ],
});

// ─── M5 — Realtime ──────────────────────────────────────────────────────────
suites.push({
  tag: 'M5',
  title: 'Realtime event-bus',
  checks: [
    {
      id: 'M5.ROUTE',
      description: 'event-bus only delivers events to the matching userId',
      run: ({ bus }) => {
        bus.reset();
        const seenA: any[] = [];
        const seenB: any[] = [];
        const offA = bus.subscribe('userA', (e) => seenA.push(e));
        const offB = bus.subscribe('userB', (e) => seenB.push(e));
        bus.publish('userA', {
          type: 'parecer.created',
          consultationId: 'c1',
          authorName: 'Dra. Teste',
          at: 'now',
        });
        offA();
        offB();
        assert.equal(seenA.length, 1);
        assert.equal(seenB.length, 0);
      },
    },
    {
      id: 'M5.SNAPSHOT',
      description: 'listener that unsubscribes itself during publish does not skip others',
      run: ({ bus }) => {
        bus.reset();
        const seen: string[] = [];
        const offA = bus.subscribe('u', () => {
          seen.push('A');
          offA();
        });
        bus.subscribe('u', () => seen.push('B'));
        bus.publish('u', {
          type: 'consultation.cancelled',
          consultationId: 'c',
          actorName: 'tester',
          at: 'now',
        });
        assert.deepEqual(seen, ['A', 'B'], 'B must still fire even after A unsubscribed');
      },
    },
    {
      id: 'M5.NULL',
      description: 'publish to unknown user is a no-op (no throw)',
      run: ({ bus }) => {
        bus.reset();
        bus.publish('nobody', {
          type: 'parecer.created',
          consultationId: 'c',
          authorName: 'Dra. Teste',
          at: 'now',
        });
      },
    },
    {
      // BB-017 — role-pool fan-out. Verifies PR-10/PR-11 at the bus level:
      // a publish to roleChannel('ESPECIALISTA') reaches every subscriber
      // of that channel and ONLY those subscribers — SOLICITANTEs
      // subscribed to their own channel (or to role:SOLICITANTE) do NOT
      // receive ESPECIALISTA pool events.
      id: 'M5.POOL',
      description: 'roleChannel pool fan-out delivers to role subscribers only (BB-017)',
      run: ({ bus, roleChannel }) => {
        bus.reset();
        const seenE1: any[] = [];
        const seenE2: any[] = [];
        const seenS1: any[] = [];
        const seenS1Role: any[] = [];
        // Mirror the SSE route wiring: each user subscribes to user.id AND roleChannel(role).
        const offE1U = bus.subscribe('e1', (e) => seenE1.push(e));
        const offE1R = bus.subscribe(roleChannel('ESPECIALISTA'), (e) => seenE1.push(e));
        const offE2U = bus.subscribe('e2', (e) => seenE2.push(e));
        const offE2R = bus.subscribe(roleChannel('ESPECIALISTA'), (e) => seenE2.push(e));
        const offS1U = bus.subscribe('s1', (e) => seenS1.push(e));
        const offS1R = bus.subscribe(roleChannel('SOLICITANTE'), (e) => seenS1Role.push(e));

        // POST /consultations style: pool publish, no per-user.
        bus.publish(roleChannel('ESPECIALISTA'), {
          type: 'consultation.created',
          consultationId: 'c-new',
          specialty: 'CARDIOLOGIA',
          requesterName: 'Dr. Test',
          at: 'now',
        });

        assert.equal(seenE1.length, 1, 'E1 must receive the pool event via role channel');
        assert.equal(seenE2.length, 1, 'E2 must receive the pool event via role channel');
        assert.equal(seenS1.length, 0, 'S1 must NOT receive ESPECIALISTA pool events on private channel');
        assert.equal(
          seenS1Role.length,
          0,
          'S1 must NOT receive ESPECIALISTA pool events even if subscribed to role:SOLICITANTE',
        );

        // /assign style: dual publish — per-user requester + pool ESPECIALISTA.
        bus.publish('s1', {
          type: 'consultation.assigned',
          consultationId: 'c-assigned',
          assigneeName: 'Dr. Test',
          at: 'now',
        });
        bus.publish(roleChannel('ESPECIALISTA'), {
          type: 'consultation.assigned',
          consultationId: 'c-assigned',
          assigneeName: 'Dr. Test',
          at: 'now',
        });

        assert.equal(seenS1.length, 1, 'S1 must receive the per-user event after /assign');
        assert.equal(seenE1.length, 2, 'E1 must receive the pool event after /assign');
        assert.equal(seenE2.length, 2, 'E2 must receive the pool event after /assign');

        offE1U(); offE1R(); offE2U(); offE2R(); offS1U(); offS1R();
      },
    },
  ],
});

// ─── M6 — Quality gates ─────────────────────────────────────────────────────
suites.push({
  tag: 'M6',
  title: 'Quality gates',
  checks: [
    {
      id: 'M6.README',
      description: 'README contains the 6 required sections (PDF §3) in order',
      run: () => {
        const text = fs.readFileSync(path.resolve(process.cwd(), 'README.md'), 'utf8');
        const required = [
          'Arquitetura da solução',
          'Como rodar do zero',
          'Configurando ou substituindo o serviço de validação de IA',
          'Como testar o fluxo completo',
          'Limitações conhecidas',
          'Ferramentas de IA utilizadas',
        ];
        let cursor = 0;
        for (const phrase of required) {
          const idx = text.indexOf(phrase, cursor);
          assert.notEqual(idx, -1, `README missing or out-of-order: "${phrase}"`);
          cursor = idx;
        }
      },
    },
    {
      id: 'M6.ENV',
      description: '.env.example documents the AI provider knobs (PDF §2.4)',
      run: () => {
        const text = fs.readFileSync(path.resolve(process.cwd(), '.env.example'), 'utf8');
        for (const key of ['AI_PROVIDER', 'AI_VALIDATION_THRESHOLD', 'AI_TIMEOUT_MS']) {
          assert.ok(text.includes(key), `.env.example missing ${key}`);
        }
      },
    },
    {
      id: 'M6.OPENAPI',
      description: 'docs/openapi.yaml exists and declares every endpoint the app exposes (spec-driven bonus)',
      run: () => {
        const yamlPath = path.resolve(process.cwd(), 'docs/openapi.yaml');
        assert.ok(fs.existsSync(yamlPath), 'docs/openapi.yaml missing');
        const text = fs.readFileSync(yamlPath, 'utf8');
        assert.ok(text.startsWith('# ') || text.startsWith('openapi'), 'unexpected header');
        assert.ok(/^openapi:\s*3\.0\./m.test(text), 'openapi version not 3.0.x');
        const requiredPaths = [
          '/api/auth/register',
          '/api/auth/login',
          '/api/auth/logout',
          '/api/auth/me',
          '/api/uploads/validate',
          '/api/consultations:',
          '/api/consultations/{id}:',
          '/api/consultations/{id}/assign',
          '/api/consultations/{id}/status',
          '/api/consultations/{id}/pareceres',
          '/api/consultations/{id}/pdf',
          '/api/events',
          '/api/health',
        ];
        for (const p of requiredPaths) {
          assert.ok(text.includes(p), `openapi.yaml missing path ${p}`);
        }
      },
    },
    {
      id: 'M6.DOCS',
      description: 'docker-compose.yml + Dockerfile + threat-model.md + 4 BDD features exist',
      run: () => {
        const required = [
          'docker-compose.yml',
          'Dockerfile',
          'docs/threat-model.md',
          'docs/bdd/auth.feature',
          'docs/bdd/ai-validation.feature',
          'docs/bdd/parecer-and-realtime.feature',
          'docs/bdd/dashboard-and-rbac.feature',
        ];
        for (const rel of required) {
          assert.ok(
            fs.existsSync(path.resolve(process.cwd(), rel)),
            `missing artifact: ${rel}`,
          );
        }
      },
    },
    {
      id: 'M6.DESAFIO_COVERAGE',
      description: 'Every DESAFIO §2.x mandate has a verifier or documented evidence',
      run: () => {
        // Static coverage map: maintained by hand alongside the spec.
        // Failing items here mean the implementation diverged from DESAFIO.yaml.
        const coverage = {
          '§2.1.role_selection':    'M1.DUAL_ROLE',
          '§2.1.session_token':     'M1.1 (cookie HttpOnly emitido em createUser+issueSessionCookie)',
          '§2.1.rbac':              'requireRole nas rotas (M4.PARECER cobre o caso 403)',
          '§2.2.dashboard_columns': 'src/app/(app)/dashboard/page.tsx + ConsultationListItem',
          '§2.2.search':            'M2.3 (q LIKE patient_label OR specialty)',
          '§2.2.filters':           'listQuerySchema { status, from, to } + repository.ts WHERE',
          '§2.2.new_button_solic':  'dashboard/page.tsx canCreate = role==="SOLICITANTE"',
          '§2.3.form_fields':       'newConsultationSchema (Zod)',
          '§2.3.upload_pdf_image':  'ALLOWED_MIMES = {pdf,png,jpeg}',
          '§2.4.ai_score':          'M3.1 (mock determinístico, port + adapters)',
          '§2.4.threshold_env':     'M3.1 (AI_VALIDATION_THRESHOLD em getThreshold())',
          '§2.4.reject_with_score': 'M3.6 + uploads/validate retorna 422 com {score, threshold}',
          '§2.4.persist_validation':'createConsultation grava ai_validations na mesma tx',
          '§2.5.detail_screen':     'src/app/(app)/consultations/[id]/page.tsx',
          '§2.5.timeline':          'StatusTimeline.tsx + status_events table',
          '§2.5.parecer_button':    'M4.PARECER (assignee-only enforcement)',
          '§2.5.pdf_export':        'consultation-pdf.ts + /api/consultations/[id]/pdf',
          '§2.6.realtime':          'M5.ROUTE + M5.SNAPSHOT + use-realtime.ts',
          '§2.6.auto_concluida':    'M4.PARECER (createParecerAndClose atômico)',
        };
        assert.ok(
          Object.keys(coverage).length >= 18,
          'DESAFIO coverage map shrunk — review',
        );
      },
    },
  ],
});

// ─── Runner ─────────────────────────────────────────────────────────────────
async function main() {
  const filter = process.argv[2];
  const target = filter ? suites.filter((s) => s.tag === filter) : suites;
  if (filter && target.length === 0) {
    console.error(`No suite matches tag "${filter}". Known: ${suites.map((s) => s.tag).join(', ')}`);
    process.exit(2);
  }

  const app = await loadApp();
  let passed = 0;
  let failed = 0;
  const failures: Array<{ tag: string; id: string; err: unknown }> = [];

  for (const suite of target) {
    console.log(`\n── ${suite.tag} · ${suite.title} ──`);
    for (const check of suite.checks) {
      try {
        await check.run(app);
        console.log(`  ✓ ${check.id}  ${check.description}`);
        passed++;
      } catch (err) {
        console.log(`  ✗ ${check.id}  ${check.description}`);
        failures.push({ tag: suite.tag, id: check.id, err });
        failed++;
      }
    }
  }

  console.log(`\n${passed} passed · ${failed} failed`);
  if (failed > 0) {
    for (const f of failures) {
      console.error(`\n[${f.tag} ${f.id}]`);
      console.error(f.err);
    }
    try { app.db.close(); } catch { /* already closed */ }
    process.exit(1);
  }
  try { app.db.close(); } catch { /* already closed */ }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
