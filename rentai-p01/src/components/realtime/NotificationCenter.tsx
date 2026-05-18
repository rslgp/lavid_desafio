'use client';
import * as React from 'react';
import {
  Snackbar, Alert, AlertTitle, Button, Stack, Box,
} from '@mui/material';
import { usePathname, useRouter } from 'next/navigation';
import { useRealtime } from '@/lib/realtime/use-realtime';
import { describeEvent, type EventDescriptor } from '@/lib/realtime/copy';
import type { Role } from '@/types/domain';

// =============================================================================
// App-shell-level toast surface for realtime events.
//
// Mounted once inside AppShell so every authenticated page picks up
// notifications without re-implementing snackbar plumbing. The detail
// page mutes its own consult's events here (de-dup against the inline
// state-change UI on that page).
//
// Doctrine:
//   - v1_0_principal_coloring_specialist_ict6 — hue + icon. The hue
//     comes from `severity` mapped to the MUI palette, which itself reads
//     `lib/theme/colors.ts`. No hex literal lives here.
//   - v1_0_principal_uiux_defold_solone — toasts auto-dismiss + carry an
//     explicit action so a notification can convert into navigation.
//   - v5_0_compact_software_engineer_principles — copy SOT in
//     `lib/realtime/copy.tsx`; this component only renders.
// =============================================================================

function isViewingConsult(pathname: string, consultationId: string): boolean {
  return pathname.startsWith(`/consultations/${consultationId}`);
}

type Active = EventDescriptor & { key: number; consultationId: string };

export function NotificationCenter({ viewer }: { viewer: Role }) {
  const router = useRouter();
  const pathname = usePathname() ?? '';
  const [active, setActive] = React.useState<Active | null>(null);
  const keyRef = React.useRef(0);

  useRealtime((event) => {
    if (isViewingConsult(pathname, event.consultationId)) return;
    const desc = describeEvent(event, viewer);
    if (!desc) return;
    keyRef.current += 1;
    setActive({ ...desc, key: keyRef.current, consultationId: event.consultationId });
  });

  if (!active) {
    return (
      <Snackbar open={false} anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }} />
    );
  }

  const close = () => setActive(null);
  const open = () => {
    router.push(`/consultations/${active.consultationId}`);
    close();
  };

  return (
    <Snackbar
      key={active.key}
      open
      autoHideDuration={6000}
      onClose={(_, reason) => {
        if (reason === 'clickaway') return;
        close();
      }}
      anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
    >
      <Alert
        severity={active.severity}
        icon={active.icon}
        variant="filled"
        onClose={close}
        role="status"
        aria-live="polite"
        sx={{ minWidth: 320, alignItems: 'flex-start' }}
      >
        <Stack spacing={0.5}>
          <AlertTitle sx={{ mb: 0 }}>{active.title}</AlertTitle>
          <Box component="span">{active.message}</Box>
          <Box>
            <Button
              size="small"
              onClick={open}
              variant="text"
              sx={{
                color: 'inherit',
                textDecoration: 'underline',
                pl: 0,
                '&:hover': { backgroundColor: 'transparent', textDecoration: 'underline' },
              }}
            >
              {active.actionLabel}
            </Button>
          </Box>
        </Stack>
      </Alert>
    </Snackbar>
  );
}
