export type QueueMode = 'dia_util' | 'indiana';

export type UserRole = 'driver' | 'admin';

export interface AuthUser {
  role: UserRole;
  unitId?: string;
  unitNumber?: number;
  unitCode?: string;
  unitName?: string;
  mustChangePassword?: boolean;
}

export interface EncaixadoItem {
  entryId: string;
  unitId: string;
  unitNumber: number;
  unitCode: string;
  unitName: string;
  position: number;
  requestedAt: string;
  encaixadoAt: string;
  lastEncaixeAt: string;
  isExtraManual: boolean;
}

export interface EsperaItem {
  entryId: string;
  unitId: string;
  unitNumber: number;
  unitCode: string;
  unitName: string;
  position: number;
  requestedAt: string;
  lastEncaixeAt: string | null;
}

export interface PlataformaItem {
  entryId: string;
  unitId: string;
  unitNumber: number;
  unitCode: string;
  unitName: string;
  requestedAt: string;
  encaixadoAt: string | null;
  lastEncaixeAt: string | null;
  platformAt: string;
  platformReason: 'normal' | 'adiantou' | 'abertura_4h';
}

export interface CadastroUnitItem {
  id: string;
  number: number;
  code: string;
  name: string;
  lastEncaixeAt: string | null;
  inEspera: boolean;
}

export interface AdminUnitItem {
  id: string;
  number: number;
  code: string;
  name: string;
  pin: string;
  lastEncaixeAt: string | null;
  queueStatus: 'encaixado' | 'espera' | 'disponivel';
}

export interface HistoryLogItem {
  id: string;
  action: string;
  details: string;
  actor: string;
  createdAt: string;
}

export interface BoardState {
  mode: QueueMode;
  autoMode: QueueMode;
  isManualMode: boolean;
  brasiliaDate: string;
  brasiliaTime: string;
  brasiliaWeekdayLabel: string;
  isMadrugadaBlocked: boolean;
  encaixados: EncaixadoItem[];
  espera: EsperaItem[];
  plataforma: PlataformaItem[];
  cadastro: CadastroUnitItem[];
  myUnitStatus: {
    unitId: string;
    unitNumber: number;
    unitCode: string;
    unitName: string;
    status: 'livre' | 'encaixado' | 'espera';
    position: number | null;
    encaixadoAt: string | null;
    lastEncaixeAt: string | null;
    canEnterPlatform: boolean;
    canAdiantar: boolean;
    canDesistir: boolean;
    canMarcarDisponivel: boolean;
  } | null;
  canAdminManualEncaixe: boolean;
  serverNow: string;
}

export interface TripLogRecord {
  id: string;
  unitId: string;
  unitNumber: number;
  unitCode: string;
  unitName: string;
  dateStr: string;
  requestedAt: string;
  encaixadoAt: string | null;
  platformAt: string;
  platformReason: 'normal' | 'adiantou' | 'abertura_4h';
  waitToEncaixeMinutes: number;
  waitTotalMinutes: number;
}

export interface DailyTripStat {
  dateStr: string;
  weekdayLabel: string;
  totalTrips: number;
  normalTrips: number;
  adiantouTrips: number;
  abertura4hTrips: number;
  avgWaitToEncaixeMinutes: number;
  avgWaitTotalMinutes: number;
  maxWaitTotalMinutes: number;
}

export interface AdminStatsSummary {
  trips: TripLogRecord[];
  activeWaitingCount: number;
  activeWaitingAvgMinutes: number;
  todayDateStr: string;
}
