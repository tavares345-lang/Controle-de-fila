export interface BrasiliaNow {
  dateStr: string; // YYYY-MM-DD
  timeStr: string; // HH:mm
  weekday: number; // 0 = Sun, 1 = Mon, ..., 6 = Sat
  weekdayLabel: string;
  hour: number;
  minute: number;
  iso: string;
}

const WEEKDAY_MAP: Record<string, number> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
};

const WEEKDAY_LABELS_PT: Record<number, string> = {
  0: 'Domingo',
  1: 'Segunda-feira',
  2: 'Terça-feira',
  3: 'Quarta-feira',
  4: 'Quinta-feira',
  5: 'Sexta-feira',
  6: 'Sábado',
};

const datePartsFormatter = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/Sao_Paulo',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  weekday: 'short',
  hour12: false,
});

const displayDateTimeFormatter = new Intl.DateTimeFormat('pt-BR', {
  timeZone: 'America/Sao_Paulo',
  day: '2-digit',
  month: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

const displayTimeFormatter = new Intl.DateTimeFormat('pt-BR', {
  timeZone: 'America/Sao_Paulo',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

export function getBrasiliaNow(date: Date = new Date()): BrasiliaNow {
  const parts = datePartsFormatter.formatToParts(date);
  const lookup: Record<string, string> = {};
  for (const part of parts) {
    if (part.type !== 'literal') {
      lookup[part.type] = part.value;
    }
  }

  const rawHour = Number.parseInt(lookup.hour ?? '0', 10);
  const hour = rawHour === 24 ? 0 : rawHour;
  const minute = Number.parseInt(lookup.minute ?? '0', 10);
  const weekday = WEEKDAY_MAP[lookup.weekday ?? 'Mon'] ?? 1;

  return {
    dateStr: `${lookup.year}-${lookup.month}-${lookup.day}`,
    timeStr: `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`,
    weekday,
    weekdayLabel: WEEKDAY_LABELS_PT[weekday] ?? 'Dia útil',
    hour,
    minute,
    iso: date.toISOString(),
  };
}

export function formatBrasiliaDateTime(iso: string | null | undefined): string {
  if (!iso) return 'Ainda não encaixou';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'Ainda não encaixou';
  return displayDateTimeFormatter.format(d).replace(',', '');
}

export function formatBrasiliaTime(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return displayTimeFormatter.format(d);
}

export function formatUnitCode(num: number): string {
  return String(num).padStart(2, '0');
}
