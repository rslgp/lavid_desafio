'use client';
import * as React from 'react';
import { Box, Card, CardContent, Stack, TextField, Button, Typography, Alert, Link as MuiLink } from '@mui/material';
import HealthAndSafetyIcon from '@mui/icons-material/HealthAndSafety';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';

// Restrict post-login redirect to same-origin paths; an attacker-controlled
// ?next=//evil.example would otherwise allow phishing right after auth.
function safeNext(raw: string | null): string {
  if (!raw) return '/dashboard';
  if (!raw.startsWith('/') || raw.startsWith('//') || raw.startsWith('/\\')) {
    return '/dashboard';
  }
  return raw;
}

// `useSearchParams` opts the route out of static rendering. Next 14 enforces
// a Suspense boundary so the parts that don't need the query can still be
// statically prerendered; everything below it streams in on the client.
function LoginForm() {
  const router = useRouter();
  const sp = useSearchParams();
  const next = safeNext(sp.get('next'));
  const [email, setEmail] = React.useState('');
  const [password, setPassword] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const [err, setErr] = React.useState<string | null>(null);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErr(data.message ?? 'Falha no login.');
        return;
      }
      router.push(next);
      router.refresh();
    } catch {
      setErr('Falha de rede. Verifique sua conexão.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={onSubmit} noValidate>
      <Stack spacing={2}>
        <TextField label="E-mail" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoFocus />
        <TextField label="Senha" type="password" value={password} onChange={(e) => setPassword(e.target.value)} required />
        {err && <Alert severity="error" role="alert">{err}</Alert>}
        <Button type="submit" variant="contained" disabled={busy}>
          Entrar
        </Button>
        <Typography variant="body2" align="center" color="text.secondary">
          Sem conta? <MuiLink component={Link} href="/register">Cadastre-se</MuiLink>
        </Typography>
      </Stack>
    </form>
  );
}

export default function LoginPage() {
  return (
    <Box sx={{ minHeight: '100vh', display: 'grid', placeItems: 'center', bgcolor: 'background.default', p: 2 }}>
      <Card sx={{ width: 420 }}>
        <CardContent>
          <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 1 }}>
            <HealthAndSafetyIcon color="primary" />
            <Typography variant="h5">ReNTAI</Typography>
          </Stack>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 3 }}>
            Entre para acessar suas teleconsultorias.
          </Typography>
          <React.Suspense fallback={null}>
            <LoginForm />
          </React.Suspense>
        </CardContent>
      </Card>
    </Box>
  );
}
