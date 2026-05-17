'use client';
import * as React from 'react';
import {
  Stack, Typography, Paper, TextField, Button, MenuItem, Alert, Box,
} from '@mui/material';
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { SPECIALTIES, SPECIALTY_LABELS, type Specialty } from '@/types/domain';
import { UploadDropzone, type ValidatedUpload } from '@/components/domain/UploadDropzone';

export default function NewConsultationPage() {
  const router = useRouter();
  const [patientLabel, setPatientLabel] = React.useState('');
  const [patientBirthdate, setPatientBirthdate] = React.useState('');
  const [specialty, setSpecialty] = React.useState<Specialty>('CARDIOLOGIA');
  const [hypothesis, setHypothesis] = React.useState('');
  const [clinicalHistory, setClinicalHistory] = React.useState('');
  const [upload, setUpload] = React.useState<ValidatedUpload | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [err, setErr] = React.useState<string | null>(null);
  const [touched, setTouched] = React.useState(false);

  const errors = {
    patientLabel: patientLabel.trim().length === 0 ? 'Informe nome ou iniciais.' : null,
    patientBirthdate: !/^\d{4}-\d{2}-\d{2}$/.test(patientBirthdate)
      ? 'Data inválida (YYYY-MM-DD).'
      : null,
    hypothesis: hypothesis.trim().length < 3 ? 'Hipótese muito curta.' : null,
    clinicalHistory: clinicalHistory.trim().length < 3 ? 'História clínica muito curta.' : null,
    upload: !upload ? 'Anexe um documento clínico validado.' : null,
  };
  const hasError = Object.values(errors).some(Boolean);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setTouched(true);
    if (hasError || !upload) {
      setErr('Confira os campos sinalizados antes de enviar.');
      return;
    }
    setBusy(true);
    setErr(null);
    try {
      const res = await fetch('/api/consultations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          patientLabel,
          patientBirthdate,
          specialty,
          hypothesis,
          clinicalHistory,
          uploadKey: upload.uploadKey,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) { setErr(data.message ?? 'Falha ao criar teleconsultoria.'); return; }
      router.push(`/consultations/${data.id}`);
    } catch {
      setErr('Falha de rede ao criar a teleconsultoria.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Stack spacing={3}>
      <Stack direction="row" alignItems="center" spacing={1}>
        <Button component={Link} href="/dashboard" startIcon={<ArrowBackIcon />} size="small">
          Voltar
        </Button>
        <Typography variant="h5">Nova Teleconsultoria</Typography>
      </Stack>

      <Paper sx={{ p: 3 }}>
        <form onSubmit={submit} noValidate>
          <Stack spacing={2}>
            <Stack direction={{ xs: 'column', md: 'row' }} spacing={2}>
              <TextField
                label="Paciente (nome ou iniciais)"
                value={patientLabel}
                onChange={(e) => setPatientLabel(e.target.value)}
                error={touched && !!errors.patientLabel}
                helperText={touched ? errors.patientLabel ?? ' ' : ' '}
                fullWidth required
              />
              <TextField
                label="Data de nascimento"
                type="date"
                InputLabelProps={{ shrink: true }}
                value={patientBirthdate}
                onChange={(e) => setPatientBirthdate(e.target.value)}
                error={touched && !!errors.patientBirthdate}
                helperText={touched ? errors.patientBirthdate ?? ' ' : ' '}
                required
              />
              <TextField
                select label="Especialidade"
                value={specialty}
                onChange={(e) => setSpecialty(e.target.value as Specialty)}
                sx={{ minWidth: 240 }}
                required
              >
                {SPECIALTIES.map((s) => (
                  <MenuItem key={s} value={s}>{SPECIALTY_LABELS[s]}</MenuItem>
                ))}
              </TextField>
            </Stack>
            <TextField
              label="Hipótese diagnóstica"
              value={hypothesis}
              onChange={(e) => setHypothesis(e.target.value)}
              error={touched && !!errors.hypothesis}
              helperText={touched ? errors.hypothesis ?? ' ' : ' '}
              multiline minRows={2}
              required
            />
            <TextField
              label="História clínica resumida"
              value={clinicalHistory}
              onChange={(e) => setClinicalHistory(e.target.value)}
              error={touched && !!errors.clinicalHistory}
              helperText={touched ? errors.clinicalHistory ?? ' ' : ' '}
              multiline minRows={4}
              required
            />

            <Box>
              <Typography variant="subtitle2" sx={{ mb: 1 }}>
                Documento de apoio (PDF, PNG ou JPEG)
              </Typography>
              <UploadDropzone
                onValidated={setUpload}
                onCleared={() => setUpload(null)}
              />
              {touched && errors.upload && (
                <Typography variant="caption" color="error" sx={{ mt: 1, display: 'block' }}>
                  {errors.upload}
                </Typography>
              )}
            </Box>

            {err && <Alert severity="error" role="alert">{err}</Alert>}

            <Stack direction="row" justifyContent="flex-end" spacing={1}>
              <Button component={Link} href="/dashboard">Cancelar</Button>
              <Button type="submit" variant="contained" disabled={busy}>
                Criar teleconsultoria
              </Button>
            </Stack>
          </Stack>
        </form>
      </Paper>
    </Stack>
  );
}
