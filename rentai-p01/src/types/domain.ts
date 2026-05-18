// Domain types — single source of truth shared between server and client.
// Kept narrow and explicit; no leaking of DB row shapes outside lib/db.

export type Role = 'SOLICITANTE' | 'ESPECIALISTA';

export const SPECIALTIES = [
  'CARDIOLOGIA',
  'CIRURGIA_ROBOTICA',
  'ODONTOLOGIA',
  'DOENCAS_RARAS',
  'OXIGENOTERAPIA',
] as const;
export type Specialty = (typeof SPECIALTIES)[number];

export const SPECIALTY_LABELS: Record<Specialty, string> = {
  CARDIOLOGIA: 'Cardiologia',
  CIRURGIA_ROBOTICA: 'Cirurgia Robótica',
  ODONTOLOGIA: 'Odontologia',
  DOENCAS_RARAS: 'Doenças Raras',
  OXIGENOTERAPIA: 'Oxigenoterapia',
};

export const STATUSES = ['PENDENTE', 'EM_ANDAMENTO', 'CONCLUIDA', 'CANCELADA'] as const;
export type Status = (typeof STATUSES)[number];

export const STATUS_LABELS: Record<Status, string> = {
  PENDENTE: 'Pendente',
  EM_ANDAMENTO: 'Em andamento',
  CONCLUIDA: 'Concluída',
  CANCELADA: 'Cancelada',
};

export interface SessionUser {
  id: string;
  email: string;
  fullName: string;
  role: Role;
  specialties: Specialty[];
  // BB-014 — trust gradient. Self-registered ESPECIALISTAs land as false;
  // seeded / admin-provisioned ESPECIALISTAs land as true. SOLICITANTEs
  // are always true (their role grants no clinical authorship privilege).
  // UI surfaces a "Não verificado" chip next to unverified assignees so
  // the SOLICITANTE reading a parecer sees the trust level.
  isVerified: boolean;
}

export interface ConsultationListItem {
  id: string;
  patientLabel: string;
  specialty: Specialty;
  status: Status;
  createdAt: string;
  requesterName: string;
  assigneeName: string | null;
}

export interface StatusEvent {
  id: string;
  fromStatus: Status | null;
  toStatus: Status;
  actorName: string;
  at: string;
  reason: string | null;
}

export interface Parecer {
  id: string;
  authorId: string;
  authorName: string;
  content: string;
  createdAt: string;
}

export interface AiValidationRecord {
  score: number;
  thresholdApplied: number;
  provider: string;
  providerVersion: string;
  accepted: boolean;
  validatedAt: string;
}

export interface AttachmentRecord {
  filename: string;
  mime: string;
  sizeBytes: number;
  sha256: string;
}

export interface ConsultationDetail {
  id: string;
  patientLabel: string;
  patientBirthdate: string;
  specialty: Specialty;
  hypothesis: string;
  clinicalHistory: string;
  status: Status;
  createdAt: string;
  updatedAt: string;
  requester: { id: string; fullName: string };
  // BB-014 — assignee carries isVerified so the consultation detail page
  // can render the trust badge inline with the specialist's name.
  assignee: { id: string; fullName: string; isVerified: boolean } | null;
  attachment: AttachmentRecord | null;
  aiValidation: AiValidationRecord | null;
  statusEvents: StatusEvent[];
  pareceres: Parecer[];
}
