// SOT for "how do we render an event to a human".
//
// Both NotificationCenter (the app-shell-level toast) and the detail
// page's inline toast read from this module so the copy, severity, and
// icon choice can never drift between the two surfaces. UX-ICT6 doctrine:
// every semantic hue is paired with a shape (icon) so the signal survives
// grayscale and color-blindness; consumers MUST render both.
import * as React from 'react';
import AssignmentIcon from '@mui/icons-material/Assignment';
import AssignmentTurnedInIcon from '@mui/icons-material/AssignmentTurnedIn';
import EventBusyIcon from '@mui/icons-material/EventBusy';
import RateReviewIcon from '@mui/icons-material/RateReview';
import type { RealtimeEvent } from './event-bus';
import type { Role } from '@/types/domain';
import { SPECIALTY_LABELS } from '@/types/domain';

export type EventSeverity = 'success' | 'info' | 'warning';

export interface EventDescriptor {
  severity: EventSeverity;
  icon: React.ReactElement;
  title: string;
  message: string;
  actionLabel: string;
}

/**
 * Translate a wire event into the copy + visual hooks a human should see.
 * Returns null when the event is not actionable for this viewer (e.g. an
 * ESPECIALISTA hearing about a peer's assignment) — call sites should
 * treat null as "mute, no toast".
 */
export function describeEvent(event: RealtimeEvent, viewer: Role): EventDescriptor | null {
  switch (event.type) {
    case 'consultation.created':
      if (viewer !== 'ESPECIALISTA') return null;
      return {
        severity: 'info',
        icon: <AssignmentIcon />,
        title: 'Nova teleconsultoria',
        message: `${event.requesterName} solicitou parecer em ${SPECIALTY_LABELS[event.specialty]}.`,
        actionLabel: 'Abrir',
      };
    case 'consultation.assigned':
      if (viewer === 'SOLICITANTE') {
        return {
          severity: 'success',
          icon: <AssignmentTurnedInIcon />,
          title: 'Sua consulta foi aceita',
          message: `${event.assigneeName} está analisando o caso.`,
          actionLabel: 'Ver detalhes',
        };
      }
      // ESPECIALISTA: this fires for every peer pickup. The dashboard
      // reload drops the row from PENDENTE silently — a toast about a
      // peer's pickup would be noise.
      return null;
    case 'consultation.cancelled':
      return {
        severity: 'warning',
        icon: <EventBusyIcon />,
        title: 'Teleconsultoria cancelada',
        message: `Cancelada por ${event.actorName}.`,
        actionLabel: 'Ver',
      };
    case 'parecer.created':
      if (viewer !== 'SOLICITANTE') return null;
      return {
        severity: 'success',
        icon: <RateReviewIcon />,
        title: 'Parecer registrado',
        message: `${event.authorName} concluiu o parecer.`,
        actionLabel: 'Ler',
      };
  }
}
