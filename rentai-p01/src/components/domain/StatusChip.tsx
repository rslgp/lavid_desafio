'use client';
import { Chip } from '@mui/material';
import HourglassEmptyIcon from '@mui/icons-material/HourglassEmpty';
import PlayCircleOutlineIcon from '@mui/icons-material/PlayCircleOutline';
import CheckCircleOutlineIcon from '@mui/icons-material/CheckCircleOutline';
import BlockIcon from '@mui/icons-material/Block';
import * as React from 'react';
import type { Status } from '@/types/domain';
import { STATUS_LABELS } from '@/types/domain';

// WCAG 1.4.1 — pair color with shape. Each status gets a distinct icon so
// the chip remains legible in grayscale, in protanopia / deuteranopia, and
// at peripheral vision.  Doctrine: anti_patterns.color_only_state.
type ChipColor = 'default' | 'warning' | 'info' | 'success' | 'error';

const COLOR: Record<Status, ChipColor> = {
  PENDENTE: 'warning',
  EM_ANDAMENTO: 'info',
  CONCLUIDA: 'success',
  CANCELADA: 'error',
};

const ICON: Record<Status, React.ReactElement> = {
  PENDENTE: <HourglassEmptyIcon fontSize="small" />,
  EM_ANDAMENTO: <PlayCircleOutlineIcon fontSize="small" />,
  CONCLUIDA: <CheckCircleOutlineIcon fontSize="small" />,
  CANCELADA: <BlockIcon fontSize="small" />,
};

export function StatusChip({ status }: { status: Status }) {
  return (
    <Chip
      size="small"
      label={STATUS_LABELS[status]}
      color={COLOR[status]}
      icon={ICON[status]}
      variant="outlined"
      aria-label={`Status: ${STATUS_LABELS[status]}`}
    />
  );
}
