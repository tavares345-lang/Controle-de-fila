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
