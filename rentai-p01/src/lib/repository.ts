// Thin repository layer over better-sqlite3. Keeps SQL in one place and
// guarantees row-to-DTO mapping. Transactions are exposed for the
// transitions that must be atomic (create consultation, register parecer).
import { db, uuid } from './db';
import type {
  ConsultationDetail,
  ConsultationListItem,
  Parecer,
  Role,
  Specialty,
  Status,
  StatusEvent,
} from '@/types/domain';

// ─── Users ──────────────────────────────────────────────────────────────
interface UserRow {
  id: string;
  email: string;
  password_hash: string;
  role: Role;
  full_name: string;
  specialties: string;
  is_verified: number;
}

export function findUserByEmail(email: string): UserRow | null {
  return (
    (db
      .prepare('SELECT * FROM users WHERE LOWER(email) = LOWER(?)')
      .get(email) as UserRow) ?? null
  );
}

export function findUserById(id: string): UserRow | null {
  return (db.prepare('SELECT * FROM users WHERE id = ?').get(id) as UserRow) ?? null;
}

export function createUser(args: {
  email: string;
  passwordHash: string;
  role: Role;
  fullName: string;
  specialties: Specialty[];
  // BB-014 trust gradient. Defaults to false for self-registration paths
  // (so the SOLICITANTE-side UI can render "Não verificado" next to the
  // assignee). Seed sets true for the pre-provisioned ESPECIALISTAs so
  // the avaliador's full-flow walkthrough still shows them as trusted.
  isVerified?: boolean;
}): string {
  const id = uuid();
  db.prepare(
    'INSERT INTO users (id, email, password_hash, role, full_name, specialties, is_verified) VALUES (?, ?, ?, ?, ?, ?, ?)',
  ).run(
    id,
    args.email,
    args.passwordHash,
    args.role,
    args.fullName,
    JSON.stringify(args.specialties),
    args.isVerified ? 1 : 0,
  );
  return id;
}

// ─── Consultations ──────────────────────────────────────────────────────
interface ListFilters {
  status?: Status;
  q?: string;
  from?: string;
  to?: string;
  page: number;
  pageSize: number;
}

export function listConsultationsFor(
  user: { id: string; role: Role },
  f: ListFilters,
): { items: ConsultationListItem[]; total: number } {
  const where: string[] = [];
  const params: any[] = [];

  if (user.role === 'SOLICITANTE') {
    where.push('c.requester_id = ?');
    params.push(user.id);
  } else {
    where.push('(c.assignee_id = ? OR c.assignee_id IS NULL)');
    params.push(user.id);
  }
  if (f.status) {
    where.push('c.status = ?');
    params.push(f.status);
  }
  if (f.from) {
    where.push("date(c.created_at) >= date(?)");
    params.push(f.from);
  }
  if (f.to) {
    where.push("date(c.created_at) <= date(?)");
    params.push(f.to);
  }
  if (f.q) {
    // patient_label is free-form; specialty is uppercase-keyed. LOWER()
    // on both sides handles either casing the user types.
    where.push('(LOWER(c.patient_label) LIKE LOWER(?) OR LOWER(c.specialty) LIKE LOWER(?))');
    const like = `%${f.q}%`;
    params.push(like, like);
  }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const offset = (f.page - 1) * f.pageSize;

  const items = db
    .prepare(
      `SELECT c.id, c.patient_label, c.specialty, c.status, c.created_at,
              ur.full_name AS requester_name, ua.full_name AS assignee_name
       FROM consultations c
       JOIN users ur ON ur.id = c.requester_id
       LEFT JOIN users ua ON ua.id = c.assignee_id
       ${whereSql}
       ORDER BY c.created_at DESC
       LIMIT ? OFFSET ?`,
    )
    .all(...params, f.pageSize, offset) as Array<{
    id: string;
    patient_label: string;
    specialty: Specialty;
    status: Status;
    created_at: string;
    requester_name: string;
    assignee_name: string | null;
  }>;

  const total =
    (db.prepare(`SELECT COUNT(*) AS n FROM consultations c ${whereSql}`).get(...params) as {
      n: number;
    }).n;

  return {
    items: items.map((r) => ({
      id: r.id,
      patientLabel: r.patient_label,
      specialty: r.specialty,
      status: r.status,
      createdAt: r.created_at,
      requesterName: r.requester_name,
      assigneeName: r.assignee_name,
    })),
    total,
  };
}

export interface CreateConsultArgs {
  id: string;
  requesterId: string;
  patientLabel: string;
  patientBirthdate: string;
  specialty: Specialty;
  hypothesis: string;
  clinicalHistory: string;
  attachment: {
    filename: string;
    storagePath: string;
    mime: string;
    sizeBytes: number;
    sha256: string;
  };
  aiValidation: {
    score: number;
    thresholdApplied: number;
    provider: string;
    providerVersion: string;
    accepted: boolean;
    raw: unknown;
    // ISO-8601 instant the AI returned its verdict. Persisted explicitly
    // (instead of relying on the SQL datetime('now') default) so the
    // audit trail records when the AI actually ran — not when the
    // consultation row was created, which can be hours later via the
    // staging window. DESAFIO §2.4.
    validatedAt: string;
  };
}

export function createConsultation(args: CreateConsultArgs): string {
  const consultId = args.id;
  const tx = db.transaction(() => {
    db.prepare(
      `INSERT INTO consultations (id, requester_id, patient_label, patient_birthdate, specialty, hypothesis, clinical_history, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'PENDENTE')`,
    ).run(
      consultId,
      args.requesterId,
      args.patientLabel,
      args.patientBirthdate,
      args.specialty,
      args.hypothesis,
      args.clinicalHistory,
    );
    db.prepare(
      `INSERT INTO attachments (id, consultation_id, filename, storage_path, mime, size_bytes, sha256)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      uuid(),
      consultId,
      args.attachment.filename,
      args.attachment.storagePath,
      args.attachment.mime,
      args.attachment.sizeBytes,
      args.attachment.sha256,
    );
    db.prepare(
      `INSERT INTO ai_validations (id, consultation_id, score, threshold_applied, provider, provider_version, accepted, raw_response_json, validated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      uuid(),
      consultId,
      args.aiValidation.score,
      args.aiValidation.thresholdApplied,
      args.aiValidation.provider,
      args.aiValidation.providerVersion,
      args.aiValidation.accepted ? 1 : 0,
      JSON.stringify(args.aiValidation.raw),
      args.aiValidation.validatedAt,
    );
    db.prepare(
      `INSERT INTO status_events (id, consultation_id, from_status, to_status, actor_id, reason)
       VALUES (?, ?, NULL, 'PENDENTE', ?, 'created')`,
    ).run(uuid(), consultId, args.requesterId);
  });
  // .immediate() matches the discipline already applied to transitionStatus
  // and createParecerAndClose. This tx is write-only today (no SELECT guard,
  // so no current TOCTOU), but acquiring the write lock at tx start is a
  // free defense-in-depth: future code added inside the body cannot
  // accidentally introduce a SELECT-then-write race. Enforced by
  // scripts/fitness-realtime.sh FF-R1.
  tx.immediate();
  return consultId;
}

export function getConsultationDetail(
  id: string,
  viewer: { id: string; role: Role },
): ConsultationDetail | null {
  const row = db
    .prepare(
      `SELECT c.*,
              ur.full_name    AS requester_name,
              ua.full_name    AS assignee_name,
              ua.is_verified  AS assignee_is_verified
       FROM consultations c
       JOIN users ur ON ur.id = c.requester_id
       LEFT JOIN users ua ON ua.id = c.assignee_id
       WHERE c.id = ?`,
    )
    .get(id) as any;
  if (!row) return null;

  // Visibility mirrors the list query (listConsultationsFor):
  //   SOLICITANTE → only their own consultations.
  //   ESPECIALISTA → consultations assigned to them, plus PENDENTE (unclaimed).
  // Without the ESPECIALISTA branch, any logged-in specialist could read any
  // other specialist's consultations — including completed/cancelled ones with
  // full PII (hypothesis, history, attachment metadata) — by guessing the
  // UUID. Same IDOR exposed via /pdf and /status.
  if (viewer.role === 'SOLICITANTE' && row.requester_id !== viewer.id) return null;
  if (
    viewer.role === 'ESPECIALISTA' &&
    row.assignee_id !== viewer.id &&
    row.status !== 'PENDENTE'
  ) {
    return null;
  }

  const attachment = db
    .prepare('SELECT filename, mime, size_bytes, sha256 FROM attachments WHERE consultation_id = ?')
    .get(id) as any;
  const ai = db
    .prepare(
      'SELECT score, threshold_applied, provider, provider_version, accepted, validated_at FROM ai_validations WHERE consultation_id = ?',
    )
    .get(id) as any;
  const events = db
    .prepare(
      `SELECT se.id, se.from_status, se.to_status, se.reason, se.at, u.full_name AS actor_name
       FROM status_events se JOIN users u ON u.id = se.actor_id
       WHERE se.consultation_id = ? ORDER BY se.at ASC`,
    )
    .all(id) as Array<{
    id: string;
    from_status: Status | null;
    to_status: Status;
    reason: string | null;
    at: string;
    actor_name: string;
  }>;
  const pareceres = db
    .prepare(
      `SELECT p.id, p.author_id, p.content, p.created_at, u.full_name AS author_name
       FROM pareceres p JOIN users u ON u.id = p.author_id
       WHERE p.consultation_id = ? ORDER BY p.created_at ASC`,
    )
    .all(id) as Array<{
    id: string;
    author_id: string;
    content: string;
    created_at: string;
    author_name: string;
  }>;

  return {
    id: row.id,
    patientLabel: row.patient_label,
    patientBirthdate: row.patient_birthdate,
    specialty: row.specialty,
    hypothesis: row.hypothesis,
    clinicalHistory: row.clinical_history,
    status: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    requester: { id: row.requester_id, fullName: row.requester_name },
    assignee: row.assignee_id
      ? {
          id: row.assignee_id,
          fullName: row.assignee_name,
          isVerified: !!row.assignee_is_verified,
        }
      : null,
    attachment: attachment
      ? {
          filename: attachment.filename,
          mime: attachment.mime,
          sizeBytes: attachment.size_bytes,
          sha256: attachment.sha256,
        }
      : null,
    aiValidation: ai
      ? {
          score: ai.score,
          thresholdApplied: ai.threshold_applied,
          provider: ai.provider,
          providerVersion: ai.provider_version,
          accepted: !!ai.accepted,
          validatedAt: ai.validated_at,
        }
      : null,
    statusEvents: events.map<StatusEvent>((e) => ({
      id: e.id,
      fromStatus: e.from_status,
      toStatus: e.to_status,
      actorName: e.actor_name,
      reason: e.reason,
      at: e.at,
    })),
    pareceres: pareceres.map<Parecer>((p) => ({
      id: p.id,
      authorId: p.author_id,
      authorName: p.author_name,
      content: p.content,
      createdAt: p.created_at,
    })),
  };
}

// ─── Status state machine ───────────────────────────────────────────────
const VALID_TRANSITIONS: Record<Status, Status[]> = {
  PENDENTE: ['EM_ANDAMENTO', 'CANCELADA'],
  EM_ANDAMENTO: ['CONCLUIDA', 'CANCELADA'],
  CONCLUIDA: [],
  CANCELADA: [],
};

export function canTransition(from: Status, to: Status): boolean {
  return VALID_TRANSITIONS[from].includes(to);
}

export class TransitionError extends Error {
  constructor(
    public readonly code:
      | 'not_found'
      | 'invalid_transition'
      | 'already_assigned'
      | 'expected_status_mismatch',
    message: string,
    public readonly current?: Status,
    public readonly currentAssigneeId?: string | null,
  ) {
    super(message);
  }
}

/**
 * Atomic status transition with TOCTOU protection.
 *
 * The previous version SELECTed the current status outside the transaction,
 * then validated it, then ran the UPDATE in a tx — two concurrent requests
 * could both pass the guard and step on each other (e.g., a second
 * /assign succeeding after the first had already moved the row to
 * EM_ANDAMENTO). Now SELECT + guard + UPDATE + INSERT INTO status_events
 * all live inside one immediate transaction; SQLite's WAL serializes
 * writers so a racing transition will see the post-commit state and fail
 * cleanly with `invalid_transition`.
 *
 * Optional guards let callers express their pre-conditions declaratively:
 *   - expectedFromStatus: refuse if current row status != this value
 *   - expectedAssigneeId: 'none' (must be null) | string (must equal)
 *                        | undefined (no check)
 */
export function transitionStatus(args: {
  consultationId: string;
  to: Status;
  actorId: string;
  assigneeId?: string | null;
  reason?: string;
  expectedFromStatus?: Status;
  expectedAssigneeId?: 'none' | string;
}): { from: Status; to: Status } {
  let from: Status = 'PENDENTE';
  const tx = db.transaction(() => {
    const row = db
      .prepare('SELECT status, assignee_id FROM consultations WHERE id = ?')
      .get(args.consultationId) as
      | { status: Status; assignee_id: string | null }
      | undefined;
    if (!row) throw new TransitionError('not_found', 'consultation not found');

    from = row.status;

    if (args.expectedFromStatus && row.status !== args.expectedFromStatus) {
      throw new TransitionError(
        'expected_status_mismatch',
        `expected ${args.expectedFromStatus}, found ${row.status}`,
        row.status,
        row.assignee_id,
      );
    }
    if (args.expectedAssigneeId !== undefined) {
      const expectsNone = args.expectedAssigneeId === 'none';
      const ok = expectsNone
        ? row.assignee_id === null
        : row.assignee_id === args.expectedAssigneeId;
      if (!ok) {
        throw new TransitionError(
          'already_assigned',
          'assignee precondition failed',
          row.status,
          row.assignee_id,
        );
      }
    }
    if (!canTransition(row.status, args.to)) {
      throw new TransitionError(
        'invalid_transition',
        `cannot move from ${row.status} to ${args.to}`,
        row.status,
        row.assignee_id,
      );
    }

    if (args.assigneeId !== undefined) {
      db.prepare(
        `UPDATE consultations SET status = ?, assignee_id = ?, updated_at = datetime('now') WHERE id = ?`,
      ).run(args.to, args.assigneeId, args.consultationId);
    } else {
      db.prepare(
        `UPDATE consultations SET status = ?, updated_at = datetime('now') WHERE id = ?`,
      ).run(args.to, args.consultationId);
    }
    db.prepare(
      `INSERT INTO status_events (id, consultation_id, from_status, to_status, actor_id, reason)
       VALUES (?, ?, ?, ?, ?, ?)`,
    ).run(uuid(), args.consultationId, row.status, args.to, args.actorId, args.reason ?? null);
  });
  // better-sqlite3: .immediate() opens a write transaction up-front, preventing
  // a sneaky reader→writer upgrade deadlock if two requests interleave.
  tx.immediate();
  return { from, to: args.to };
}

// ─── Pareceres ──────────────────────────────────────────────────────────
export function createParecerAndClose(args: {
  consultationId: string;
  authorId: string;
  content: string;
}): { parecerId: string } {
  const parecerId = uuid();
  const tx = db.transaction(() => {
    const c = db.prepare('SELECT status, assignee_id FROM consultations WHERE id = ?').get(
      args.consultationId,
    ) as { status: Status; assignee_id: string | null } | undefined;
    if (!c) throw new Error('consultation not found');
    if (c.assignee_id !== args.authorId) throw Object.assign(new Error('not assignee'), { code: 'not_assignee' });
    if (c.status !== 'EM_ANDAMENTO') {
      throw Object.assign(new Error('wrong status'), { code: 'invalid_transition' });
    }
    db.prepare(
      'INSERT INTO pareceres (id, consultation_id, author_id, content) VALUES (?, ?, ?, ?)',
    ).run(parecerId, args.consultationId, args.authorId, args.content);
    db.prepare(
      `UPDATE consultations SET status = 'CONCLUIDA', updated_at = datetime('now') WHERE id = ?`,
    ).run(args.consultationId);
    db.prepare(
      `INSERT INTO status_events (id, consultation_id, from_status, to_status, actor_id, reason)
       VALUES (?, ?, 'EM_ANDAMENTO', 'CONCLUIDA', ?, 'parecer registrado')`,
    ).run(uuid(), args.consultationId, args.authorId);
  });
  // .immediate() acquires a write lock at the start of the tx (same fix as
  // transitionStatus). Without it, two parallel POST /pareceres from the
  // same assignee can both pass the SELECT guard before either reaches the
  // UPDATE, producing two pareceres + two CONCLUIDA status_events.
  tx.immediate();
  return { parecerId };
}

export function getRequesterIdOf(consultationId: string): string | null {
  const r = db.prepare('SELECT requester_id FROM consultations WHERE id = ?').get(consultationId) as
    | { requester_id: string }
    | undefined;
  return r?.requester_id ?? null;
}

/**
 * Compact lookup for realtime fan-out: returns both principals' ids and
 * display names in a single round-trip so notify.* helpers don't need to
 * load the full ConsultationDetail just to write a toast.
 */
export function getConsultationPrincipals(
  consultationId: string,
): {
  requesterId: string;
  requesterName: string;
  assigneeId: string | null;
  assigneeName: string | null;
  specialty: Specialty;
} | null {
  const row = db
    .prepare(
      `SELECT c.requester_id, c.assignee_id, c.specialty,
              ur.full_name AS requester_name,
              ua.full_name AS assignee_name
       FROM consultations c
       JOIN users ur ON ur.id = c.requester_id
       LEFT JOIN users ua ON ua.id = c.assignee_id
       WHERE c.id = ?`,
    )
    .get(consultationId) as
    | {
        requester_id: string;
        assignee_id: string | null;
        specialty: Specialty;
        requester_name: string;
        assignee_name: string | null;
      }
    | undefined;
  if (!row) return null;
  return {
    requesterId: row.requester_id,
    requesterName: row.requester_name,
    assigneeId: row.assignee_id,
    assigneeName: row.assignee_name,
    specialty: row.specialty,
  };
}
