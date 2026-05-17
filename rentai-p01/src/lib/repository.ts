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
}): string {
  const id = uuid();
  db.prepare(
    'INSERT INTO users (id, email, password_hash, role, full_name, specialties) VALUES (?, ?, ?, ?, ?, ?)',
  ).run(id, args.email, args.passwordHash, args.role, args.fullName, JSON.stringify(args.specialties));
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
      `INSERT INTO ai_validations (id, consultation_id, score, threshold_applied, provider, provider_version, accepted, raw_response_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      uuid(),
      consultId,
      args.aiValidation.score,
      args.aiValidation.thresholdApplied,
      args.aiValidation.provider,
      args.aiValidation.providerVersion,
      args.aiValidation.accepted ? 1 : 0,
      JSON.stringify(args.aiValidation.raw),
    );
    db.prepare(
      `INSERT INTO status_events (id, consultation_id, from_status, to_status, actor_id, reason)
       VALUES (?, ?, NULL, 'PENDENTE', ?, 'created')`,
    ).run(uuid(), consultId, args.requesterId);
  });
  tx();
  return consultId;
}

export function getConsultationDetail(
  id: string,
  viewer: { id: string; role: Role },
): ConsultationDetail | null {
  const row = db
    .prepare(
      `SELECT c.*, ur.full_name AS requester_name, ua.full_name AS assignee_name
       FROM consultations c
       JOIN users ur ON ur.id = c.requester_id
       LEFT JOIN users ua ON ua.id = c.assignee_id
       WHERE c.id = ?`,
    )
    .get(id) as any;
  if (!row) return null;

  // visibility: solicitante sees only their own; especialista sees pending + their assigned
  if (viewer.role === 'SOLICITANTE' && row.requester_id !== viewer.id) return null;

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
    assignee: row.assignee_id ? { id: row.assignee_id, fullName: row.assignee_name } : null,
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

export function transitionStatus(args: {
  consultationId: string;
  to: Status;
  actorId: string;
  assigneeId?: string | null;
  reason?: string;
}): { from: Status; to: Status } {
  const row = db
    .prepare('SELECT status FROM consultations WHERE id = ?')
    .get(args.consultationId) as { status: Status } | undefined;
  if (!row) throw new Error('consultation not found');
  const from = row.status;
  if (!canTransition(from, args.to))
    throw Object.assign(new Error('invalid transition'), { code: 'invalid_transition', from, to: args.to });

  const tx = db.transaction(() => {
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
    ).run(uuid(), args.consultationId, from, args.to, args.actorId, args.reason ?? null);
  });
  tx();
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
  tx();
  return { parecerId };
}

export function getRequesterIdOf(consultationId: string): string | null {
  const r = db.prepare('SELECT requester_id FROM consultations WHERE id = ?').get(consultationId) as
    | { requester_id: string }
    | undefined;
  return r?.requester_id ?? null;
}
