'use client';
import { Chip, Tooltip } from '@mui/material';
import CheckCircleIcon from '@mui/icons-material/CheckCircle';
import CancelIcon from '@mui/icons-material/Cancel';

// Doctrine: anti_patterns.color_only_state — accepted / rejected MUST be
// signalled by shape too, not just hue. Tooltip carries the full numerical
// breakdown for screen readers and sighted users alike.
export function ScoreBadge({
  score,
  threshold,
  provider,
  accepted,
}: {
  score: number;
  threshold: number;
  provider: string;
  accepted: boolean;
}) {
  const label = `IA · ${score.toFixed(2)}`;
  const tooltip = `provider=${provider} · score=${score.toFixed(4)} · limiar=${threshold.toFixed(2)} · ${accepted ? 'aceito' : 'rejeitado'}`;
  return (
    <Tooltip title={tooltip}>
      <Chip
        size="small"
        color={accepted ? 'success' : 'error'}
        icon={accepted ? <CheckCircleIcon /> : <CancelIcon />}
        label={label}
        variant="filled"
        aria-label={`Validação IA: ${accepted ? 'aceito' : 'rejeitado'}, score ${score.toFixed(2)}, limiar ${threshold.toFixed(2)}.`}
      />
    </Tooltip>
  );
}
