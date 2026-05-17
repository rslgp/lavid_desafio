'use client';
import * as React from 'react';
import {
  Box, Card, CardContent, Stack, TextField, Button, Typography, Alert,
  Link as MuiLink, ToggleButtonGroup, ToggleButton, FormControl, InputLabel,
  Select, MenuItem, Chip, OutlinedInput, FormHelperText,
} from '@mui/material';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { SPECIALTIES, SPECIALTY_LABELS, type Role, type Specialty } from '@/types/domain';

export default function RegisterPage() {
  const router = useRouter();
  const [role, setRole] = React.useState<Role>('SOLICITANTE');
  const [email, setEmail] = React.useState('');
  const [password, setPassword] = React.useState('');
  const [fullName, setFullName] = React.useState('');
  const [specialties, setSpecialties] = React.useState<Specialty[]>([]);
  const [busy, setBusy] = React.useState(false);
  const [err, setErr] = React.useState<string | null>(null);
  const [touched, setTouched] = React.useState(false);

  const specialtiesError =
    role === 'ESPECIALISTA' && specialties.length === 0
      ? 'Selecione ao menos uma especialidade.'
      : null;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setTouched(true);
    if (specialtiesError) return;
    setBusy(true);
    setErr(null);
    try {
      const res = await fetch('/api/auth/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email,
          password,
          fullName,
          role,
          specialties: role === 'ESPECIALISTA' ? specialties : [],
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErr(data.message ?? 'Falha no cadastro.');
        return;
      }
      router.push('/dashboard');
      router.refresh();
    } catch {
      setErr('Falha de rede. Verifique sua conexão.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Box sx={{ minHeight: '100vh', display: 'grid', placeItems: 'center', bgcolor: 'background.default', p: 2 }}>
      <Card sx={{ width: 520 }}>
        <CardContent>
          <Typography variant="h5" sx={{ mb: 1 }}>Cadastro</Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 3 }}>
            Selecione seu perfil para acessar as funcionalidades correspondentes.
            Em produção, contas de Especialista exigiriam verificação adicional
            de CRM/conselho profissional (ver README §5).
          </Typography>
          <form onSubmit={submit} noValidate>
            <Stack spacing={2}>
              <ToggleButtonGroup
                exclusive
                value={role}
                onChange={(_, v) => v && setRole(v)}
                color="primary"
                fullWidth
                aria-label="Perfil"
              >
                <ToggleButton value="SOLICITANTE">Solicitante (APS)</ToggleButton>
                <ToggleButton value="ESPECIALISTA">Especialista</ToggleButton>
              </ToggleButtonGroup>

              <TextField
                label="Nome completo"
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                required
                autoFocus
              />
              <TextField
                label="E-mail"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
              />
              <TextField
                label="Senha (mín. 8 caracteres)"
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
              />

              {role === 'ESPECIALISTA' && (
                <FormControl error={touched && !!specialtiesError}>
                  <InputLabel id="specialties-label">Especialidades</InputLabel>
                  <Select
                    labelId="specialties-label"
                    multiple
                    value={specialties}
                    onChange={(e) => setSpecialties(e.target.value as Specialty[])}
                    input={<OutlinedInput label="Especialidades" />}
                    renderValue={(sel) => (
                      <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.5 }}>
                        {(sel as Specialty[]).map((s) => (
                          <Chip key={s} label={SPECIALTY_LABELS[s]} size="small" />
                        ))}
                      </Box>
                    )}
                  >
                    {SPECIALTIES.map((s) => (
                      <MenuItem key={s} value={s}>{SPECIALTY_LABELS[s]}</MenuItem>
                    ))}
                  </Select>
                  {touched && specialtiesError && (
                    <FormHelperText>{specialtiesError}</FormHelperText>
                  )}
                </FormControl>
              )}

              {err && <Alert severity="error" role="alert">{err}</Alert>}
              <Button type="submit" variant="contained" disabled={busy}>
                Criar conta
              </Button>
              <Typography variant="body2" align="center" color="text.secondary">
                Já tem conta? <MuiLink component={Link} href="/login">Entrar</MuiLink>
              </Typography>
            </Stack>
          </form>
        </CardContent>
      </Card>
    </Box>
  );
}
