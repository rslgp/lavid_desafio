'use client';
import * as React from 'react';
import {
  Stack, Typography, Paper, Box, Button, Divider, Snackbar, Alert,
  Dialog, DialogTitle, DialogContent, DialogContentText, DialogActions,
  Chip, Tooltip,
} from '@mui/material';
import VerifiedIcon from '@mui/icons-material/Verified';
import GppMaybeIcon from '@mui/icons-material/GppMaybe';
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import DownloadIcon from '@mui/icons-material/Download';
import AssignmentIndIcon from '@mui/icons-material/AssignmentInd';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import type { ConsultationDetail, SessionUser } from '@/types/domain';
import { SPECIALTY_LABELS } from '@/types/domain';
import { StatusChip } from '@/components/domain/StatusChip';
import { StatusTimeline } from '@/components/domain/StatusTimeline';
import { ScoreBadge } from '@/components/domain/ScoreBadge';
import { ParecerForm } from '@/components/domain/ParecerForm';
import { useRealtime } from '@/lib/realtime/use-realtime';
import { describeEvent, type EventDescriptor } from '@/lib/realtime/copy';
import { formatDateTime, formatRelative } from '@/lib/format';

export default function ConsultationDetailPage({ params }: { params: { id: string } }) {
  const router = useRouter();
  const [data, setData] = React.useState<ConsultationDetail | null>(null);
  const [user, setUser] = React.useState<SessionUser | null>(null);
  const [toast, setToast] = React.useState<EventDescriptor | null>(null);
  const [err, setErr] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [confirmCancel, setConfirmCancel] = React.useState(false);

  const load = React.useCallback(async () => {
    try {
      const [meRes, detRes] = await Promise.all([
        fetch('/api/auth/me', { cache: 'no-store' }),
        fetch(`/api/consultations/${params.id}`, { cache: 'no-store' }),
      ]);
      const me = await meRes.json();
      setUser(me.user);
      if (!detRes.ok) {
        const j = await detRes.json().catch(() => ({}));
        setErr(j.message ?? 'Não foi possível carregar.');
        return;
      }
      setData(await detRes.json());
    } catch {
      setErr('Falha de rede. Verifique sua conexão e tente novamente.');
    }
  }, [params.id]);

  React.useEffect(() => { void load(); }, [load]);

  // Inline confirmation on the detail page: the user already sees the
  // data refresh (status chip, parecer list, assignee field), so the
  // toast just confirms what changed. Copy comes from the same SOT as
  // the app-shell NotificationCenter — both surfaces never drift.
  // NotificationCenter is mounted in AppShell and self-mutes for the
  // consult we're viewing, so the user does not get a double toast.
  useRealtime((ev) => {
    if (ev.consultationId !== params.id) return;
    if (user) {
      const desc = describeEvent(ev, user.role);
      if (desc) setToast(desc);
    }
    void load();
  });

  if (err) {
    return <Alert severity="error" role="alert">{err}</Alert>;
  }
  if (!data || !user) {
    return <Typography>Carregando…</Typography>;
  }

  const canAssign =
    user.role === 'ESPECIALISTA' &&
    data.status === 'PENDENTE' &&
    data.assignee === null;

  const canRegisterParecer =
    user.role === 'ESPECIALISTA' &&
    data.assignee?.id === user.id &&
    data.status === 'EM_ANDAMENTO';

  const canCancel =
    user.role === 'SOLICITANTE' &&
    data.requester.id === user.id &&
    (data.status === 'PENDENTE' || data.status === 'EM_ANDAMENTO');

  async function assign() {
    setBusy(true);
    try {
      const res = await fetch(`/api/consultations/${params.id}/assign`, { method: 'POST' });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) { setErr(j.message ?? 'Não foi possível atribuir a consulta.'); return; }
      await load();
    } catch {
      setErr('Falha de rede ao atribuir a consulta.');
    } finally {
      setBusy(false);
    }
  }

  async function doCancel() {
    setConfirmCancel(false);
    setBusy(true);
    try {
      const res = await fetch(`/api/consultations/${params.id}/status`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'CANCELADA', reason: 'cancelada pelo solicitante' }),
      });
      if (res.ok) {
        router.refresh();
        await load();
      } else {
        const j = await res.json().catch(() => ({}));
        setErr(j.message ?? 'Não foi possível cancelar.');
      }
    } catch {
      setErr('Falha de rede ao cancelar.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Stack spacing={3}>
      <Stack direction="row" alignItems="center" spacing={2} flexWrap="wrap">
        <Button component={Link} href="/dashboard" startIcon={<ArrowBackIcon />} size="small">
          Voltar
        </Button>
        <Typography variant="h5">Teleconsultoria</Typography>
        <Box sx={{ fontFamily: 'monospace', color: 'text.secondary' }}>#{data.id.slice(0, 8)}</Box>
        <StatusChip status={data.status} />
        <Box sx={{ flexGrow: 1 }} />
        {canAssign && (
          <Button
            variant="contained"
            color="secondary"
            size="small"
            startIcon={<AssignmentIndIcon />}
            onClick={assign}
            disabled={busy}
          >
            Atribuir a mim
          </Button>
        )}
        <Button
          href={`/api/consultations/${data.id}/pdf`}
          component="a"
          startIcon={<DownloadIcon />}
          variant="outlined"
          size="small"
        >
          Exportar PDF
        </Button>
        {canCancel && (
          <Button color="error" variant="outlined" size="small" onClick={() => setConfirmCancel(true)} disabled={busy}>
            Cancelar
          </Button>
        )}
      </Stack>

      <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr', md: '7fr 5fr' } }}>
        <Box>
          <Paper sx={{ p: 3 }}>
            <Typography variant="overline" color="text.secondary">Dados clínicos</Typography>
            <Box sx={{ mt: 1, display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' }, rowGap: 1, columnGap: 2 }}>
              <Box><b>Paciente:</b> {data.patientLabel}</Box>
              <Box><b>Nascimento:</b> {data.patientBirthdate}</Box>
              <Box><b>Especialidade:</b> {SPECIALTY_LABELS[data.specialty]}</Box>
              <Box><b>Solicitante:</b> {data.requester.fullName}</Box>
              <Box sx={{ gridColumn: { sm: '1 / -1' } }}>
                <Stack direction="row" spacing={1} alignItems="center" component="span" sx={{ display: 'inline-flex' }}>
                  <span><b>Especialista:</b> {data.assignee?.fullName ?? '—'}</span>
                  {data.assignee && (
                    data.assignee.isVerified ? (
                      <Tooltip title="Especialista verificado (cadastro provisionado pela equipe).">
                        <Chip
                          size="small"
                          color="success"
                          icon={<VerifiedIcon />}
                          label="Verificado"
                          variant="outlined"
                          aria-label="Especialista verificado"
                        />
                      </Tooltip>
                    ) : (
                      <Tooltip title="Especialista NÃO verificado. Em produção, contas de Especialista exigiriam verificação de CRM/conselho profissional. Avalie o parecer com este contexto.">
                        <Chip
                          size="small"
                          color="warning"
                          icon={<GppMaybeIcon />}
                          label="Não verificado"
                          variant="outlined"
                          aria-label="Especialista não verificado"
                        />
                      </Tooltip>
                    )
                  )}
                </Stack>
              </Box>
            </Box>
            <Divider sx={{ my: 2 }} />
            <Typography variant="subtitle2">Hipótese diagnóstica</Typography>
            <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap', mb: 2 }}>{data.hypothesis}</Typography>
            <Typography variant="subtitle2">História clínica</Typography>
            <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap' }}>{data.clinicalHistory}</Typography>
          </Paper>

          {data.attachment && data.aiValidation && (
            <Paper sx={{ p: 3, mt: 2 }}>
              <Typography variant="overline" color="text.secondary">Anexo</Typography>
              <Stack direction="row" spacing={1} alignItems="center" sx={{ mt: 1, flexWrap: 'wrap' }}>
                <Typography variant="body2">
                  <b>{data.attachment.filename}</b> · {(data.attachment.sizeBytes / 1024).toFixed(1)} KB · {data.attachment.mime}
                </Typography>
                <ScoreBadge
                  score={data.aiValidation.score}
                  threshold={data.aiValidation.thresholdApplied}
                  provider={data.aiValidation.provider}
                  accepted={data.aiValidation.accepted}
                />
              </Stack>
              <Typography variant="caption" color="text.secondary">
                Validado por <b>{data.aiValidation.provider}</b> ({data.aiValidation.providerVersion})
                · {formatDateTime(data.aiValidation.validatedAt)}
              </Typography>
            </Paper>
          )}

          <Paper sx={{ p: 3, mt: 2 }}>
            <Typography variant="overline" color="text.secondary">Pareceres</Typography>
            {data.pareceres.length === 0 ? (
              <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
                Nenhum parecer registrado.
              </Typography>
            ) : (
              <Stack spacing={2} sx={{ mt: 1 }}>
                {data.pareceres.map((p) => (
                  <Box key={p.id} sx={{ p: 2, bgcolor: 'action.hover', borderRadius: 1 }}>
                    <Typography variant="caption" color="text.secondary">
                      {p.authorName} · {formatRelative(p.createdAt)}
                    </Typography>
                    <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap', mt: 0.5 }}>
                      {p.content}
                    </Typography>
                  </Box>
                ))}
              </Stack>
            )}
            {canRegisterParecer && (
              <Box sx={{ mt: 2 }}>
                <Divider sx={{ my: 2 }} />
                <Typography variant="subtitle2" sx={{ mb: 1 }}>Registrar parecer</Typography>
                <ParecerForm consultationId={data.id} onSubmitted={() => void load()} />
              </Box>
            )}
          </Paper>
        </Box>

        <Box>
          <Paper sx={{ p: 3 }}>
            <Typography variant="overline" color="text.secondary">Linha do tempo</Typography>
            <Box sx={{ mt: 2 }}>
              <StatusTimeline events={data.statusEvents} />
            </Box>
          </Paper>
        </Box>
      </Box>

      <Dialog open={confirmCancel} onClose={() => setConfirmCancel(false)}>
        <DialogTitle>Cancelar teleconsultoria?</DialogTitle>
        <DialogContent>
          <DialogContentText>
            Esta ação não pode ser desfeita. O especialista será notificado do cancelamento.
          </DialogContentText>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setConfirmCancel(false)}>Voltar</Button>
          <Button onClick={doCancel} color="error" variant="contained">Cancelar consulta</Button>
        </DialogActions>
      </Dialog>

      <Snackbar
        open={!!toast}
        autoHideDuration={4000}
        onClose={(_, reason) => { if (reason !== 'clickaway') setToast(null); }}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
      >
        {toast ? (
          <Alert
            severity={toast.severity}
            icon={toast.icon}
            onClose={() => setToast(null)}
            variant="filled"
            role="status"
            aria-live="polite"
          >
            <strong>{toast.title}</strong> — {toast.message}
          </Alert>
        ) : undefined}
      </Snackbar>
    </Stack>
  );
}
