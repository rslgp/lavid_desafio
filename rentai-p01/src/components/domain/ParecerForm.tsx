'use client';
import * as React from 'react';
import { Stack, TextField, Button, Alert } from '@mui/material';

export function ParecerForm({
  consultationId,
  onSubmitted,
}: {
  consultationId: string;
  onSubmitted?: () => void;
}) {
  const [content, setContent] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const [err, setErr] = React.useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    try {
      const res = await fetch(`/api/consultations/${consultationId}/pareceres`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) { setErr(data.message ?? 'Falha ao registrar parecer.'); return; }
      setContent('');
      onSubmitted?.();
    } catch {
      setErr('Falha de rede ao enviar o parecer.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} noValidate>
      <Stack spacing={1.5}>
        <TextField
          label="Parecer clínico"
          multiline
          minRows={5}
          value={content}
          onChange={(e) => setContent(e.target.value)}
          inputProps={{ maxLength: 8000, 'aria-label': 'Parecer clínico' }}
          helperText={`${content.length} / 8000 · mínimo 10 caracteres`}
        />
        {err && <Alert severity="error" role="alert">{err}</Alert>}
        <Button type="submit" variant="contained" disabled={busy || content.trim().length < 10}>
          Registrar parecer
        </Button>
      </Stack>
    </form>
  );
}
