export type QueueMode = 'dia_util' | 'indiana';

export type UserRole = 'driver' | 'admin';

export interface AuthUser {
  role: UserRole;
  unitId?: number;
  unitNumber?: number;
  unitCode?: string;
  unitName?: string;
  mustChangePassword?: boolean;
}

export interface LoginResponse {
  token: string;
  user: AuthUser;
}

export interface EncaixadoItem {
  entryId: number;
  unitId: number;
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
  entryId: number;
  unitId: number;
  unitNumber: number;
  unitCode: string;
  unitName: string;
  position: number;
  requestedAt: string;
  lastEncaixeAt: string | null;
}

export interface PlataformaItem {
  entryId: number;
  unitId: number;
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
  id: number;
  number: number;
  code: string;
  name: string;
  lastEncaixeAt: string | null;
  inEspera: boolean;
}

export interface AdminUnitItem {
  id: number;
  number: number;
  code: string;
  name: string;
  pin: string;
  lastEncaixeAt: string | null;
  queueStatus: 'encaixado' | 'espera' | 'disponivel';
}

export interface HistoryLogItem {
  id: number;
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
    unitId: number;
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
