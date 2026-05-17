// Date formatting helpers. Single source of truth so the UI is consistent
// and timestamps from SQLite (UTC "YYYY-MM-DD HH:mm:ss") parse predictably.
import { formatDistanceToNow, parseISO } from 'date-fns';
import { ptBR } from 'date-fns/locale';

function toDate(input: string): Date {
  // SQLite datetime('now') returns "YYYY-MM-DD HH:mm:ss" (no T, no zone).
  // Treat as UTC so different viewer locales agree.
  const iso = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(input)
    ? input.replace(' ', 'T') + 'Z'
    : input;
  return parseISO(iso);
}

export function formatDateTime(input: string): string {
  const d = toDate(input);
  if (Number.isNaN(d.getTime())) return input;
  return d.toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
}

export function formatRelative(input: string): string {
  const d = toDate(input);
  if (Number.isNaN(d.getTime())) return input;
  return formatDistanceToNow(d, { addSuffix: true, locale: ptBR });
}
