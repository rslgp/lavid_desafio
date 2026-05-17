'use client';
import { Box, Typography, Stack } from '@mui/material';
import HourglassEmptyIcon from '@mui/icons-material/HourglassEmpty';
import PlayCircleOutlineIcon from '@mui/icons-material/PlayCircleOutline';
import CheckCircleOutlineIcon from '@mui/icons-material/CheckCircleOutline';
import BlockIcon from '@mui/icons-material/Block';
import * as React from 'react';
import type { Status, StatusEvent } from '@/types/domain';
import { STATUS_LABELS } from '@/types/domain';

// Doctrine: anti_patterns.color_only_state. Each event is encoded by BOTH
// color (theme palette) AND icon shape, so the timeline reads identically
// in grayscale and under protan / deutan / tritan simulation.
const ICON: Record<Status, React.ReactElement> = {
  PENDENTE:     <HourglassEmptyIcon  fontSize="inherit" />,
  EM_ANDAMENTO: <PlayCircleOutlineIcon fontSize="inherit" />,
  CONCLUIDA:    <CheckCircleOutlineIcon fontSize="inherit" />,
  CANCELADA:    <BlockIcon fontSize="inherit" />,
};

const ICON_COLOR: Record<Status, string> = {
  PENDENTE:     'warning.main',
  EM_ANDAMENTO: 'info.main',
  CONCLUIDA:    'success.main',
  CANCELADA:    'error.main',
};

export function StatusTimeline({ events }: { events: StatusEvent[] }) {
  if (events.length === 0) return <Typography color="text.secondary">Sem histórico.</Typography>;
  return (
    <Stack spacing={1.5}>
      {events.map((e) => (
        <Stack key={e.id} direction="row" spacing={1.5} alignItems="flex-start">
          <Box
            aria-hidden
            sx={{
              fontSize: 16,
              lineHeight: 1,
              mt: '3px',
              color: ICON_COLOR[e.toStatus],
              display: 'inline-flex',
            }}
          >
            {ICON[e.toStatus]}
          </Box>
          <Box>
            <Typography variant="body2">
              <strong>
                {e.fromStatus ? STATUS_LABELS[e.fromStatus] : '—'} → {STATUS_LABELS[e.toStatus]}
              </strong>{' '}
              · {e.actorName}
            </Typography>
            <Typography variant="caption" color="text.secondary">
              {e.at}
              {e.reason ? ` · ${e.reason}` : ''}
            </Typography>
          </Box>
        </Stack>
      ))}
    </Stack>
  );
}
