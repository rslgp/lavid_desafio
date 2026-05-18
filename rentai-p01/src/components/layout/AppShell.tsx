'use client';
import * as React from 'react';
import { AppBar, Toolbar, Typography, Button, Box, Chip, Container } from '@mui/material';
import LogoutIcon from '@mui/icons-material/Logout';
import HealthAndSafetyIcon from '@mui/icons-material/HealthAndSafety';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import type { SessionUser } from '@/types/domain';
import { NotificationCenter } from '@/components/realtime/NotificationCenter';

export default function AppShell({
  user,
  children,
}: {
  user: SessionUser;
  children: React.ReactNode;
}) {
  const router = useRouter();
  async function logout() {
    await fetch('/api/auth/logout', { method: 'POST' });
    router.push('/login');
    router.refresh();
  }
  return (
    <>
      <AppBar
        position="static"
        color="default"
        elevation={0}
        sx={{
          bgcolor: 'background.paper',
          borderBottom: 1,
          borderColor: 'divider',
        }}
      >
        <Toolbar>
          <HealthAndSafetyIcon sx={{ color: 'primary.main', mr: 1 }} />
          <Typography variant="h6" sx={{ flexGrow: 0, mr: 3 }}>
            ReNTAI · Teleconsultoria
          </Typography>
          <Button component={Link} href="/dashboard" sx={{ mr: 1 }}>
            Dashboard
          </Button>
          <Box sx={{ flexGrow: 1 }} />
          <Chip
            size="small"
            label={user.role === 'SOLICITANTE' ? 'Solicitante (APS)' : 'Especialista'}
            color={user.role === 'SOLICITANTE' ? 'primary' : 'secondary'}
            sx={{ mr: 2 }}
          />
          <Typography variant="body2" sx={{ mr: 2 }}>
            {user.fullName}
          </Typography>
          <Button onClick={logout} startIcon={<LogoutIcon />} size="small">
            Sair
          </Button>
        </Toolbar>
      </AppBar>
      <Container maxWidth="lg" sx={{ py: 4 }}>
        {children}
      </Container>
      {/*
        Realtime toasts: mounted once at the shell so a dashboard view, a
        detail view, and the new-consultation form all share one snackbar
        surface. NotificationCenter self-mutes when the viewer is already
        on the affected consult's detail page (de-dup against the page's
        own state-change UI).
      */}
      <NotificationCenter viewer={user.role} />
    </>
  );
}
