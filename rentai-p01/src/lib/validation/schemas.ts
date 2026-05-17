import { z } from 'zod';
import { SPECIALTIES, STATUSES } from '@/types/domain';

// Public self-registration accepts both profiles (DESAFIO §2.1).
// ESPECIALISTA accounts MUST declare at least one specialty.
// In production, ESPECIALISTA accounts would additionally require CRM
// verification before being able to receive consultations — documented in
// README §5 (Limitações conhecidas). The MVP intentionally trusts the
// self-declaration so the avaliador can exercise the full flow with seeded
// or fresh accounts.
export const registerSchema = z
  .object({
    email: z.string().email('E-mail inválido.').transform((s) => s.trim().toLowerCase()),
    password: z.string().min(8, 'Senha deve ter ao menos 8 caracteres.'),
    fullName: z.string().min(3, 'Nome muito curto.'),
    role: z.enum(['SOLICITANTE', 'ESPECIALISTA']),
    specialties: z.array(z.enum(SPECIALTIES)).optional().default([]),
  })
  .superRefine((v, ctx) => {
    if (v.role === 'ESPECIALISTA' && (!v.specialties || v.specialties.length === 0)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['specialties'],
        message: 'Selecione ao menos uma especialidade.',
      });
    }
    if (v.role === 'SOLICITANTE' && v.specialties && v.specialties.length > 0) {
      // Strip silently — solicitante does not own specialties.
      v.specialties = [];
    }
  });

export const loginSchema = z.object({
  email: z.string().email().transform((s) => s.trim().toLowerCase()),
  password: z.string().min(1),
});

export const newConsultationSchema = z.object({
  patientLabel: z.string().min(1, 'Informe nome ou iniciais.').max(120),
  patientBirthdate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Data inválida (YYYY-MM-DD).'),
  specialty: z.enum(SPECIALTIES),
  hypothesis: z.string().min(3).max(2000),
  clinicalHistory: z.string().min(3).max(8000),
  // upload metadata (the actual bytes come via multipart)
  uploadKey: z.string().min(1, 'Anexo é obrigatório.'),
});

export const parecerSchema = z.object({
  content: z.string().min(10, 'Parecer muito curto.').max(8000),
});

export const statusPatchSchema = z.object({
  status: z.enum(STATUSES),
  // Free-text reason persists to status_events.reason. Without an upper
  // bound a single PATCH could write an unbounded blob into the audit log.
  reason: z.string().max(500, 'Motivo muito longo.').optional(),
});

export const listQuerySchema = z.object({
  status: z.enum(STATUSES).optional(),
  q: z.string().optional(),
  from: z.string().optional(),
  to: z.string().optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});
