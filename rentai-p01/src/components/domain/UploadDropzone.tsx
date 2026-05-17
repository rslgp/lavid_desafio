'use client';
import * as React from 'react';
import { Box, Button, Typography, LinearProgress, Alert, Stack, IconButton, Tooltip } from '@mui/material';
import CloudUploadIcon from '@mui/icons-material/CloudUpload';
import CloseIcon from '@mui/icons-material/Close';
import { ScoreBadge } from './ScoreBadge';

export interface ValidatedUpload {
  uploadKey: string;
  filename: string;
  mime: string;
  sizeBytes: number;
  score: number;
  threshold: number;
  provider: string;
  providerVersion: string;
}

export function UploadDropzone({
  onValidated,
  onCleared,
}: {
  onValidated: (u: ValidatedUpload) => void;
  /**
   * Called when the user explicitly removes a previously validated upload
   * (button "Remover"). Parents that hold the validated upload in their own
   * state should clear it here so the form-level submit guard re-engages.
   * The staged sidecar on the server is left in place; pruneStagingOrphans()
   * removes it at boot after UPLOAD_ORPHAN_TTL_MS (24h default) — no signed
   * uploadKey can be reused without the client-side state anyway.
   */
  onCleared?: () => void;
}) {
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<{ message: string; score?: number; threshold?: number } | null>(null);
  const [last, setLast] = React.useState<ValidatedUpload | null>(null);
  const [dragOver, setDragOver] = React.useState(false);
  const inputRef = React.useRef<HTMLInputElement>(null);

  function clear() {
    setLast(null);
    setError(null);
    // Reset the native input so that picking the SAME file path after a
    // clear still fires onChange (browsers skip the event when the value
    // hasn't changed).
    if (inputRef.current) inputRef.current.value = '';
    onCleared?.();
  }

  async function upload(file: File) {
    setBusy(true);
    setError(null);
    try {
      const fd = new FormData();
      fd.append('file', file);
      const res = await fetch('/api/uploads/validate', { method: 'POST', body: fd });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError({
          message: data.message ?? 'Falha na validação.',
          score: data.score,
          threshold: data.threshold,
        });
        setLast(null);
        return;
      }
      const u: ValidatedUpload = {
        uploadKey: data.uploadKey,
        filename: data.filename,
        mime: data.mime,
        sizeBytes: data.sizeBytes,
        score: data.score,
        threshold: data.threshold,
        provider: data.provider,
        providerVersion: data.providerVersion,
      };
      setLast(u);
      onValidated(u);
    } catch {
      setError({ message: 'Falha de rede ao enviar o documento. Verifique sua conexão.' });
      setLast(null);
    } finally {
      setBusy(false);
    }
  }

  function onPick(e: React.ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0];
    if (f) void upload(f);
  }

  function onDrop(e: React.DragEvent) {
    e.preventDefault();
    setDragOver(false);
    const f = e.dataTransfer.files?.[0];
    if (f) void upload(f);
  }

  return (
    <Stack spacing={1}>
      <Box
        role="button"
        tabIndex={0}
        aria-label="Área para soltar arquivo clínico"
        onClick={() => !busy && inputRef.current?.click()}
        onKeyDown={(e) => {
          if (!busy && (e.key === 'Enter' || e.key === ' ')) {
            e.preventDefault();
            inputRef.current?.click();
          }
        }}
        onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
        onDragLeave={() => setDragOver(false)}
        onDrop={onDrop}
        sx={{
          border: '2px dashed',
          borderColor: dragOver ? 'primary.main' : 'divider',
          borderRadius: 2,
          p: 3,
          textAlign: 'center',
          bgcolor: dragOver ? 'action.hover' : 'background.paper',
          cursor: busy ? 'not-allowed' : 'pointer',
          transition: 'all 120ms',
          outline: 'none',
          '&:focus-visible': { borderColor: 'primary.main', boxShadow: 1 },
        }}
      >
        <CloudUploadIcon sx={{ fontSize: 40, color: 'text.secondary' }} />
        <Typography variant="body2" sx={{ mt: 1 }}>
          Arraste um documento clínico (PDF, PNG ou JPEG) ou
        </Typography>
        <Button
          variant="outlined"
          size="small"
          sx={{ mt: 1 }}
          onClick={(e) => { e.stopPropagation(); inputRef.current?.click(); }}
          disabled={busy}
        >
          Selecionar arquivo
        </Button>
        <input
          ref={inputRef}
          hidden
          type="file"
          accept="application/pdf,image/png,image/jpeg"
          onChange={onPick}
        />
        {busy && <LinearProgress sx={{ mt: 2 }} />}
      </Box>

      {last && (
        <Alert
          severity="success"
          role="status"
          sx={{ alignItems: 'center' }}
          action={
            <Tooltip title="Remover este anexo">
              <IconButton
                aria-label="Remover anexo"
                size="small"
                color="inherit"
                onClick={clear}
                disabled={busy}
              >
                <CloseIcon fontSize="small" />
              </IconButton>
            </Tooltip>
          }
        >
          <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap">
            <span>
              <strong>{last.filename}</strong> aceito.
            </span>
            <ScoreBadge
              score={last.score}
              threshold={last.threshold}
              provider={last.provider}
              accepted
            />
          </Stack>
        </Alert>
      )}

      {error && (
        <Alert
          severity="error"
          role="alert"
          action={
            <Tooltip title="Dispensar mensagem">
              <IconButton
                aria-label="Dispensar mensagem de erro"
                size="small"
                color="inherit"
                onClick={() => setError(null)}
                disabled={busy}
              >
                <CloseIcon fontSize="small" />
              </IconButton>
            </Tooltip>
          }
        >
          {error.message}
          {error.score !== undefined && error.threshold !== undefined && (
            <Box component="span" sx={{ ml: 1, fontFamily: 'monospace' }}>
              (score={error.score?.toFixed(2)} · limiar={error.threshold?.toFixed(2)})
            </Box>
          )}
        </Alert>
      )}
    </Stack>
  );
}
