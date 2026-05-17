'use client';
import * as React from 'react';
import {
  Box, Stack, Typography, Button, Paper, Table, TableBody, TableCell, TableHead, TableRow,
  TextField, MenuItem, IconButton, CircularProgress, Alert, Pagination,
} from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import VisibilityIcon from '@mui/icons-material/Visibility';
import RefreshIcon from '@mui/icons-material/Refresh';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { STATUSES, STATUS_LABELS, SPECIALTY_LABELS, type ConsultationListItem, type SessionUser } from '@/types/domain';
import { StatusChip } from '@/components/domain/StatusChip';
import { useRealtime } from '@/lib/realtime/use-realtime';
import { formatDateTime } from '@/lib/format';

const PAGE_SIZE = 20;
const SEARCH_DEBOUNCE_MS = 300;

function useDebounced<T>(value: T, ms: number): T {
  const [debounced, setDebounced] = React.useState(value);
  React.useEffect(() => {
    const id = setTimeout(() => setDebounced(value), ms);
    return () => clearTimeout(id);
  }, [value, ms]);
  return debounced;
}

export default function Dashboard() {
  const router = useRouter();
  const [user, setUser] = React.useState<SessionUser | null>(null);
  const [items, setItems] = React.useState<ConsultationListItem[]>([]);
  const [total, setTotal] = React.useState(0);
  const [loading, setLoading] = React.useState(true);
  const [err, setErr] = React.useState<string | null>(null);

  const [status, setStatus] = React.useState<string>('');
  const [q, setQ] = React.useState('');
  const [from, setFrom] = React.useState('');
  const [to, setTo] = React.useState('');
  const [page, setPage] = React.useState(1);

  const debouncedQ = useDebounced(q, SEARCH_DEBOUNCE_MS);

  // Reset to page 1 when any filter changes
  React.useEffect(() => { setPage(1); }, [debouncedQ, status, from, to]);

  const load = React.useCallback(async () => {
    setLoading(true);
    setErr(null);
    const params = new URLSearchParams();
    if (status) params.set('status', status);
    if (debouncedQ) params.set('q', debouncedQ);
    if (from) params.set('from', from);
    if (to) params.set('to', to);
    params.set('page', String(page));
    params.set('pageSize', String(PAGE_SIZE));
    try {
      const [meRes, listRes] = await Promise.all([
        fetch('/api/auth/me', { cache: 'no-store' }),
        fetch(`/api/consultations?${params}`, { cache: 'no-store' }),
      ]);
      const me = await meRes.json();
      setUser(me.user);
      if (!listRes.ok) {
        const j = await listRes.json().catch(() => ({}));
        setErr(j.message ?? 'Não foi possível carregar a lista.');
        setItems([]);
        setTotal(0);
        return;
      }
      const list = await listRes.json();
      setItems(list.items ?? []);
      setTotal(list.total ?? 0);
    } catch {
      setErr('Falha de rede. Verifique sua conexão.');
    } finally {
      setLoading(false);
    }
  }, [status, debouncedQ, from, to, page]);

  React.useEffect(() => { void load(); }, [load]);

  useRealtime(() => { void load(); });

  const canCreate = user?.role === 'SOLICITANTE';
  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const showingFrom = total === 0 ? 0 : (page - 1) * PAGE_SIZE + 1;
  const showingTo = Math.min(page * PAGE_SIZE, total);

  return (
    <Stack spacing={3}>
      <Stack direction="row" alignItems="center" justifyContent="space-between" flexWrap="wrap" gap={1}>
        <Box>
          <Typography variant="h5">Teleconsultorias</Typography>
          <Typography variant="body2" color="text.secondary">
            {total === 0
              ? 'Nenhum registro'
              : `Exibindo ${showingFrom}–${showingTo} de ${total}`}
          </Typography>
        </Box>
        <Stack direction="row" spacing={1}>
          <IconButton onClick={() => void load()} aria-label="Atualizar"><RefreshIcon /></IconButton>
          {canCreate && (
            <Button component={Link} href="/consultations/new" variant="contained" startIcon={<AddIcon />}>
              Nova Teleconsultoria
            </Button>
          )}
        </Stack>
      </Stack>

      <Paper sx={{ p: 2 }}>
        <Stack direction={{ xs: 'column', md: 'row' }} spacing={2}>
          <TextField
            label="Buscar (paciente ou especialidade)"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            fullWidth
            size="small"
            inputProps={{ 'aria-label': 'Buscar consultas' }}
          />
          <TextField
            select label="Status" value={status} onChange={(e) => setStatus(e.target.value)} size="small" sx={{ minWidth: 180 }}
          >
            <MenuItem value="">Todos</MenuItem>
            {STATUSES.map((s) => <MenuItem key={s} value={s}>{STATUS_LABELS[s]}</MenuItem>)}
          </TextField>
          <TextField type="date" label="De" InputLabelProps={{ shrink: true }} size="small" value={from} onChange={(e) => setFrom(e.target.value)} />
          <TextField type="date" label="Até" InputLabelProps={{ shrink: true }} size="small" value={to} onChange={(e) => setTo(e.target.value)} />
        </Stack>
      </Paper>

      {err && <Alert severity="error" role="alert">{err}</Alert>}

      <Paper>
        {loading ? (
          <Box sx={{ p: 4, textAlign: 'center' }}><CircularProgress size={24} /></Box>
        ) : items.length === 0 ? (
          <Box sx={{ p: 4, textAlign: 'center', color: 'text.secondary' }}>
            Nenhuma teleconsultoria encontrada.
          </Box>
        ) : (
          <Table>
            <TableHead>
              <TableRow>
                <TableCell>ID</TableCell>
                <TableCell>Paciente</TableCell>
                <TableCell>Especialidade</TableCell>
                <TableCell>Status</TableCell>
                <TableCell>Criada em</TableCell>
                <TableCell align="right">Ações</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {items.map((c) => (
                <TableRow key={c.id} hover>
                  <TableCell sx={{ fontFamily: 'monospace' }}>{c.id.slice(0, 8)}</TableCell>
                  <TableCell>{c.patientLabel}</TableCell>
                  <TableCell>{SPECIALTY_LABELS[c.specialty]}</TableCell>
                  <TableCell><StatusChip status={c.status} /></TableCell>
                  <TableCell>{formatDateTime(c.createdAt)}</TableCell>
                  <TableCell align="right">
                    <Button
                      size="small"
                      startIcon={<VisibilityIcon />}
                      onClick={() => router.push(`/consultations/${c.id}`)}
                    >
                      Ver detalhes
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </Paper>

      {pageCount > 1 && (
        <Box sx={{ display: 'flex', justifyContent: 'center' }}>
          <Pagination
            count={pageCount}
            page={page}
            onChange={(_, p) => setPage(p)}
            color="primary"
          />
        </Box>
      )}
    </Stack>
  );
}
