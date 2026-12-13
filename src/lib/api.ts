import type { AdminUnitItem, AuthUser, BoardState, HistoryLogItem, LoginResponse } from '../types.ts';

export class ApiError extends Error {
  status: number;
  code?: string;
  constructor(message: string, status: number, code?: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

async function request<T>(
  path: string,
  options: {
    method?: string;
    token?: string | null;
    body?: unknown;
    signal?: AbortSignal;
  } = {}
): Promise<T> {
  const headers: Record<string, string> = {};
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  if (options.token) {
    headers['Authorization'] = `Bearer ${options.token}`;
  }

  const res = await fetch(path, {
    method: options.method ?? 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    signal: options.signal,
  });

  let data: Record<string, unknown> = {};
  try {
    data = (await res.json()) as Record<string, unknown>;
  } catch {
    data = {};
  }

  if (!res.ok) {
    const message = typeof data.error === 'string' ? data.error : 'Erro na comunicação com o servidor.';
    const code = typeof data.code === 'string' ? data.code : undefined;
    throw new ApiError(message, res.status, code);
  }

  return data as T;
}

export function loginDriver(unitNumber: string, pin: string): Promise<LoginResponse> {
  return request<LoginResponse>('/api/auth/login', {
    method: 'POST',
    body: { type: 'driver', unitNumber, pin },
  });
}

export function loginAdmin(username: string, password: string): Promise<LoginResponse> {
  return request<LoginResponse>('/api/auth/login', {
    method: 'POST',
    body: { type: 'admin', username, password },
  });
}

export function registerUnit(unitNumber: string, name: string, pin: string): Promise<LoginResponse> {
  return request<LoginResponse>('/api/auth/register-unit', {
    method: 'POST',
    body: { unitNumber, name, pin },
  });
}

export function logout(token: string): Promise<{ ok: boolean }> {
  return request<{ ok: boolean }>('/api/auth/logout', {
    method: 'POST',
    token,
  });
}

export function changeAdminPassword(
  token: string,
  newPassword: string,
  currentPassword?: string
): Promise<{ ok: boolean; user: AuthUser }> {
  return request<{ ok: boolean; user: AuthUser }>('/api/auth/change-admin-password', {
    method: 'POST',
    token,
    body: { newPassword, currentPassword },
  });
}

export function fetchBoard(token: string, signal?: AbortSignal): Promise<BoardState> {
  return request<BoardState>('/api/board', { token, signal });
}

export function joinQueue(token: string): Promise<BoardState> {
  return request<BoardState>('/api/queue/join', { method: 'POST', token });
}

export function enterPlatform(token: string): Promise<BoardState> {
  return request<BoardState>('/api/queue/enter-platform', { method: 'POST', token });
}

export function adiantarVez(token: string): Promise<BoardState> {
  return request<BoardState>('/api/queue/adiantar', { method: 'POST', token });
}

export function desistirQueue(token: string): Promise<BoardState> {
  return request<BoardState>('/api/queue/desistir', { method: 'POST', token });
}

export function adminManualEncaixe(token: string, unitId: number): Promise<BoardState> {
  return request<BoardState>('/api/admin/manual-encaixe', {
    method: 'POST',
    token,
    body: { unitId },
  });
}

export function adminSetMode(token: string, mode: 'dia_util' | 'indiana' | 'auto'): Promise<BoardState> {
  return request<BoardState>('/api/admin/mode', {
    method: 'POST',
    token,
    body: { mode },
  });
}

export function adminClearBoard(token: string): Promise<BoardState> {
  return request<BoardState>('/api/admin/clear-board', {
    method: 'POST',
    token,
  });
}

export function adminFetchUnits(token: string): Promise<{ units: AdminUnitItem[] }> {
  return request<{ units: AdminUnitItem[] }>('/api/admin/units', { token });
}

export function adminCreateUnit(
  token: string,
  number: number,
  name: string,
  pin: string
): Promise<{ unit: AdminUnitItem }> {
  return request<{ unit: AdminUnitItem }>('/api/admin/units', {
    method: 'POST',
    token,
    body: { number, name, pin },
  });
}

export function adminUpdateUnit(token: string, id: number, number: number, name: string): Promise<{ ok: boolean }> {
  return request<{ ok: boolean }>(`/api/admin/units/${id}`, {
    method: 'PUT',
    token,
    body: { number, name },
  });
}

export function adminUpdateUnitPin(token: string, id: number, pin: string): Promise<{ ok: boolean }> {
  return request<{ ok: boolean }>(`/api/admin/units/${id}/pin`, {
    method: 'PUT',
    token,
    body: { pin },
  });
}

export function adminDeleteUnit(token: string, id: number): Promise<{ ok: boolean }> {
  return request<{ ok: boolean }>(`/api/admin/units/${id}`, {
    method: 'DELETE',
    token,
  });
}

export function adminFetchHistory(token: string): Promise<{ history: HistoryLogItem[] }> {
  return request<{ history: HistoryLogItem[] }>('/api/admin/history', { token });
}
