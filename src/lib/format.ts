import type { BoardState } from '../types.ts';

const dateTimeFormatter = new Intl.DateTimeFormat('pt-BR', {
  timeZone: 'America/Sao_Paulo',
  day: '2-digit',
  month: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

const timeFormatter = new Intl.DateTimeFormat('pt-BR', {
  timeZone: 'America/Sao_Paulo',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

export function formatDateTimeBr(iso: string | null | undefined): string {
  if (!iso) return 'Ainda não encaixou';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return 'Ainda não encaixou';
  return dateTimeFormatter.format(date).replace(',', '');
}

export function formatTimeBr(iso: string | null | undefined): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return timeFormatter.format(date);
}

export function formatDurationMinutes(minutes: number): string {
  if (!Number.isFinite(minutes) || minutes <= 0) return '0 min';
  const total = Math.round(minutes);
  if (total < 60) return `${total} min`;
  const hours = Math.floor(total / 60);
  const rem = total % 60;
  return rem === 0 ? `${hours}h` : `${hours}h ${String(rem).padStart(2, '0')}min`;
}

export function formatDateBr(dateStr: string): string {
  const [year, month, day] = dateStr.split('-');
  if (!year || !month || !day) return dateStr;
  return `${day}/${month}/${year}`;
}

const weekdayShortFormatter = new Intl.DateTimeFormat('pt-BR', {
  timeZone: 'America/Sao_Paulo',
  weekday: 'short',
});

export function formatWeekdayShortBr(dateStr: string): string {
  const parsed = new Date(`${dateStr}T12:00:00-03:00`);
  if (Number.isNaN(parsed.getTime())) return '';
  return weekdayShortFormatter.format(parsed).replace('.', '');
}

export function buildWhatsAppText(board: BoardState): string {
  const modeLabel = board.mode === 'dia_util' ? 'Dia útil (8 vagas)' : 'Fila Indiana';
  const sourceLabel = board.isManualMode ? 'Manual' : 'Automático';
  const [year, month, day] = board.brasiliaDate.split('-');
  const dateBr = day && month && year ? `${day}/${month}/${year}` : board.brasiliaDate;

  const lines: string[] = [];
  lines.push(`*COOTRAMO — Controle de Fila*`);
  lines.push(`${dateBr} às ${board.brasiliaTime} · ${board.brasiliaWeekdayLabel}`);
  lines.push(`Modo: *${modeLabel}* (${sourceLabel})`);
  lines.push('');

  lines.push(`*ENCAIXADOS (${board.encaixados.length}):*`);
  if (board.encaixados.length === 0) {
    lines.push('Nenhuma unidade encaixada.');
  } else {
    for (const item of board.encaixados) {
      const extraTag = item.isExtraManual ? ' [Extra 9ª]' : '';
      lines.push(
        `${item.position}º - Unid. ${item.unitCode} · ${item.unitName} (${formatDateTimeBr(item.encaixadoAt)})${extraTag}`
      );
    }
  }

  if (board.mode === 'dia_util') {
    lines.push('');
    lines.push(`*LISTA DE ESPERA (${board.espera.length}):*`);
    if (board.espera.length === 0) {
      lines.push('Ninguém na espera.');
    } else {
      for (const item of board.espera) {
        const lastLabel = item.lastEncaixeAt
          ? `Último encaixe: ${formatDateTimeBr(item.lastEncaixeAt)}`
          : 'Ainda não encaixou';
        lines.push(`${item.position}º - Unid. ${item.unitCode} · ${item.unitName} (${lastLabel})`);
      }
    }
  }

  lines.push('');
  lines.push(`*ENTRARAM NA PLATAFORMA (${board.plataforma.length}):*`);
  if (board.plataforma.length === 0) {
    lines.push('Nenhuma entrada registrada.');
  } else {
    for (const item of board.plataforma) {
      const reason =
        item.platformReason === 'adiantou'
          ? ' · Adiantou a vez'
          : item.platformReason === 'abertura_4h'
            ? ' · Abertura 04h'
            : '';
      lines.push(`~Unid. ${item.unitCode} · ${item.unitName}~ (${formatTimeBr(item.platformAt)}${reason})`);
    }
  }

  return lines.join('\n');
}
