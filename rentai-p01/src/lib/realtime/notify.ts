// Single source of truth for "who hears about what".
//
// API route handlers should NOT call `bus.publish` directly — they call the
// `notify.*` helpers below. The fan-out policy (private vs role-channel,
// which counterparts get notified for a transition) lives here so a change
// in product policy is a one-file change, not a grep across handlers.
//
// Doctrine:
//   - v5 SE single_source_of_truth — "every fact has exactly one home".
//     Here the fact is the routing policy.
//   - v1_0_principal_pm_agile_solone — A+ quality move: makes the realtime
//     surface auditable in one place and testable as a unit.
import { bus, roleChannel, type RealtimeEvent } from './event-bus';
import type { Specialty } from '@/types/domain';

interface Now {
  at: string;
}
function now(): Now {
  return { at: new Date().toISOString() };
}

/**
 * A new PENDENTE consult was just created by a SOLICITANTE.
 * Fans out to every connected ESPECIALISTA so their dashboard shows the
 * new row and (in the UI) a toast inviting them to open the pool.
 */
export function notifyConsultationCreated(args: {
  consultationId: string;
  specialty: Specialty;
  requesterName: string;
}): void {
  const ev: RealtimeEvent = {
    type: 'consultation.created',
    consultationId: args.consultationId,
    specialty: args.specialty,
    requesterName: args.requesterName,
    ...now(),
  };
  bus.publish(roleChannel('ESPECIALISTA'), ev);
}

/**
 * An ESPECIALISTA took ownership of a PENDENTE consult.
 *
 * Two recipients:
 *   - the requester (private) — their dashboard updates "Especialista: —"
 *     and they get a "Sua consulta foi aceita" toast.
 *   - the ESPECIALISTA pool — every other connected specialist drops the
 *     row from their PENDENTE view (and the acting one updates their own
 *     other tabs).
 */
export function notifyConsultationAssigned(args: {
  consultationId: string;
  requesterId: string;
  assigneeName: string;
}): void {
  const ev: RealtimeEvent = {
    type: 'consultation.assigned',
    consultationId: args.consultationId,
    assigneeName: args.assigneeName,
    ...now(),
  };
  bus.publish(args.requesterId, ev);
  bus.publish(roleChannel('ESPECIALISTA'), ev);
}

/**
 * A consult was cancelled (by either party).
 *
 * Recipients = both sides of the consult (private channels) + the
 * ESPECIALISTA pool so an assigned-but-not-yet-acted pool view drops the
 * row. The actor is included; the bus tolerates publishing to a userId
 * with no subscribers — no need for the caller to deduplicate.
 */
export function notifyConsultationCancelled(args: {
  consultationId: string;
  requesterId: string;
  assigneeId: string | null;
  actorName: string;
}): void {
  const ev: RealtimeEvent = {
    type: 'consultation.cancelled',
    consultationId: args.consultationId,
    actorName: args.actorName,
    ...now(),
  };
  const recipients = new Set<string>([args.requesterId]);
  if (args.assigneeId) recipients.add(args.assigneeId);
  for (const uid of recipients) bus.publish(uid, ev);
  bus.publish(roleChannel('ESPECIALISTA'), ev);
}

/**
 * A parecer was registered, closing the consult.
 * Notifies the requester (private). The pool does not need this event —
 * other ESPECIALISTAs already lost visibility when /assign happened.
 */
export function notifyParecerCreated(args: {
  consultationId: string;
  requesterId: string;
  authorName: string;
}): void {
  const ev: RealtimeEvent = {
    type: 'parecer.created',
    consultationId: args.consultationId,
    authorName: args.authorName,
    ...now(),
  };
  bus.publish(args.requesterId, ev);
}
