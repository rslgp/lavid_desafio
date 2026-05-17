'use client';
import * as React from 'react';
import {
  Box, Card, CardContent, Stack, TextField, Button, Typography, Alert, Link as MuiLink,
} from '@mui/material';
import Link from 'next/link';
import { useRouter } from 'next/navigation';

export default function RegisterPage() {
  const router = useRouter();
  const [email, setEmail] = React.useState('');
  const [password, setPassword] = React.useState('');
  const [fullName, setFullName] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const [err, setErr] = React.useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    try {
      const res = await fetch('/api/auth/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password, fullName, role: 'SOLICITANTE' }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) { setErr(data.message ?? 'Falha no cadastro.'); return; }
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
      <Card sx={{ width: 480 }}>
        <CardContent>
          <Typography variant="h5" sx={{ mb: 1 }}>Cadastro de Solicitante</Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 3 }}>
            Profissionais da APS criam conta aqui. Contas de Especialista são provisionadas pela
            equipe ReNTAI (ver README §5).
          </Typography>
          <form onSubmit={submit} noValidate>
            <Stack spacing={2}>
              <TextField label="Nome completo" value={fullName} onChange={(e) => setFullName(e.target.value)} required autoFocus />
              <TextField label="E-mail" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
              <TextField label="Senha (mín. 8 caracteres)" type="password" value={password} onChange={(e) => setPassword(e.target.value)} required />
              {err && <Alert severity="error" role="alert">{err}</Alert>}
              <Button type="submit" variant="contained" disabled={busy}>Criar conta</Button>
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
