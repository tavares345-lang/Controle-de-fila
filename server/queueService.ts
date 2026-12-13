import { db } from './db.ts';
import { formatUnitCode, getBrasiliaNow, type BrasiliaNow } from './time.ts';
import type {
  AdminUnitItem,
  BoardState,
  CadastroUnitItem,
  EncaixadoItem,
  EsperaItem,
  HistoryLogItem,
  PlataformaItem,
  QueueMode,
} from '../src/types.ts';

interface UnitRow {
  id: number;
  number: number;
  name: string;
  pin: string;
  last_encaixe_at: string | null;
}

interface QueueJoinRow {
  id: number;
  unit_id: number;
  status: 'encaixado' | 'espera' | 'plataforma';
  position: number | null;
  requested_at: string;
  encaixado_at: string | null;
  platform_at: string | null;
  platform_reason: 'normal' | 'adiantou' | 'abertura_4h' | null;
  is_extra_manual: number;
  unit_number: number;
  unit_name: string;
  unit_last_encaixe_at: string | null;
}

export class QueueRuleError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

function getSetting(key: string): string | null {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string | null } | undefined;
  return row ? row.value : null;
}

function setSetting(key: string, value: string | null): void {
  if (value === null) {
    db.prepare('DELETE FROM settings WHERE key = ?').run(key);
  } else {
    db.prepare(
      'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
    ).run(key, value);
  }
}

export function addHistoryLog(action: string, details: string, actor: string, createdAt = new Date().toISOString()): void {
  db.prepare('INSERT INTO history_logs (action, details, actor, created_at) VALUES (?, ?, ?, ?)').run(
    action,
    details,
    actor,
    createdAt
  );
}

function getAutoModeForWeekday(weekday: number): QueueMode {
  return weekday === 0 || weekday === 6 ? 'indiana' : 'dia_util';
}

interface ModeResolution {
  mode: QueueMode;
  autoMode: QueueMode;
  isManualMode: boolean;
}

function resolveMode(now: BrasiliaNow): ModeResolution {
  const autoMode = getAutoModeForWeekday(now.weekday);
  const manualMode = getSetting('manual_mode');
  const manualModeDate = getSetting('manual_mode_date');

  if (manualModeDate === now.dateStr && (manualMode === 'dia_util' || manualMode === 'indiana')) {
    return {
      mode: manualMode,
      autoMode,
      isManualMode: true,
    };
  }

  return {
    mode: autoMode,
    autoMode,
    isManualMode: false,
  };
}

function getOrderedEncaixados(): QueueJoinRow[] {
  return db
    .prepare(
      `SELECT q.id, q.unit_id, q.status, q.position, q.requested_at, q.encaixado_at,
              q.platform_at, q.platform_reason, q.is_extra_manual,
              u.number AS unit_number, u.name AS unit_name, u.last_encaixe_at AS unit_last_encaixe_at
       FROM queue_entries q
       JOIN units u ON u.id = q.unit_id
       WHERE q.status = 'encaixado'
       ORDER BY q.position ASC, q.id ASC`
    )
    .all() as unknown as QueueJoinRow[];
}

function getOrderedEspera(): QueueJoinRow[] {
  // Espera ordering: never encaixado (last_encaixe_at IS NULL) first,
  // then oldest last_encaixe_at first, then earliest requested_at, then unit number.
  return db
    .prepare(
      `SELECT q.id, q.unit_id, q.status, q.position, q.requested_at, q.encaixado_at,
              q.platform_at, q.platform_reason, q.is_extra_manual,
              u.number AS unit_number, u.name AS unit_name, u.last_encaixe_at AS unit_last_encaixe_at
       FROM queue_entries q
       JOIN units u ON u.id = q.unit_id
       WHERE q.status = 'espera'
       ORDER BY (u.last_encaixe_at IS NULL) DESC,
                u.last_encaixe_at ASC,
                q.requested_at ASC,
                u.number ASC`
    )
    .all() as unknown as QueueJoinRow[];
}

function renumberEncaixados(): void {
  const rows = getOrderedEncaixados();
  const updatePos = db.prepare('UPDATE queue_entries SET position = ? WHERE id = ?');
  rows.forEach((row, index) => {
    const pos = index + 1;
    if (row.position !== pos) {
      updatePos.run(pos, row.id);
    }
  });
}

function reconcileModeTransition(mode: QueueMode, nowIso: string): void {
  const lastActiveMode = getSetting('last_active_mode');
  if (lastActiveMode === mode) return;

  if (lastActiveMode === 'indiana' && mode === 'dia_util') {
    const encaixados = getOrderedEncaixados();
    if (encaixados.length > 8) {
      const moveEspera = db.prepare(
        "UPDATE queue_entries SET status = 'espera', position = NULL, is_extra_manual = 0 WHERE id = ?"
      );
      for (let i = 8; i < encaixados.length; i++) {
        moveEspera.run(encaixados[i].id);
      }
      renumberEncaixados();
      addHistoryLog(
        'Transição de modo',
        'Fila Indiana voltou para Dia útil: 8 primeiros mantidos encaixados e demais movidos para espera.',
        'Sistema',
        nowIso
      );
    }
  } else if (lastActiveMode === 'dia_util' && mode === 'indiana') {
    const espera = getOrderedEspera();
    if (espera.length > 0) {
      const encaixados = getOrderedEncaixados();
      let nextPos = encaixados.length + 1;
      const promote = db.prepare(
        "UPDATE queue_entries SET status = 'encaixado', position = ?, encaixado_at = COALESCE(encaixado_at, ?) WHERE id = ?"
      );
      const updateUnitEncaixe = db.prepare('UPDATE units SET last_encaixe_at = ? WHERE id = ?');
      for (const item of espera) {
        promote.run(nextPos++, nowIso, item.id);
        updateUnitEncaixe.run(nowIso, item.unit_id);
      }
      addHistoryLog(
        'Transição de modo',
        `Dia útil mudou para Fila Indiana: ${espera.length} unidade(s) da espera encaixadas na ordem.`,
        'Sistema',
        nowIso
      );
    }
  }

  setSetting('last_active_mode', mode);
}

function ensureMadrugadaOpening(mode: QueueMode, now: BrasiliaNow): void {
  if (mode !== 'dia_util') return;
  if (now.hour < 4) return;

  const openedDate = getSetting('madrugada_opened_date');
  if (openedDate === now.dateStr) return;

  // Mark as executed for today so it runs strictly once per day
  setSetting('madrugada_opened_date', now.dateStr);

  const encaixados = getOrderedEncaixados();
  const espera = getOrderedEspera();
  if (espera.length === 0) return;

  const updateToPlatform = db.prepare(
    "UPDATE queue_entries SET status = 'plataforma', position = NULL, encaixado_at = ?, platform_at = ?, platform_reason = 'abertura_4h', is_extra_manual = 0 WHERE id = ?"
  );
  const updateToEncaixado = db.prepare(
    "UPDATE queue_entries SET status = 'encaixado', position = ?, encaixado_at = ?, is_extra_manual = 0 WHERE id = ?"
  );
  const updateUnitEncaixe = db.prepare('UPDATE units SET last_encaixe_at = ? WHERE id = ?');

  if (encaixados.length === 0) {
    // At 4h opening: up to 10 units encaixam at once: first 2 go straight to platform, next 8 stay encaixadas
    const batch = espera.slice(0, 10);
    batch.forEach((item, idx) => {
      updateUnitEncaixe.run(now.iso, item.unit_id);
      if (idx < 2) {
        updateToPlatform.run(now.iso, now.iso, item.id);
      } else {
        updateToEncaixado.run(idx - 1, now.iso, item.id);
      }
    });
    const toPlatform = Math.min(2, batch.length);
    const toEncaixado = Math.max(0, batch.length - 2);
    addHistoryLog(
      'Abertura das 04h',
      `Abertura diária executada: ${toPlatform} unidade(s) direto para plataforma e ${toEncaixado} encaixada(s).`,
      'Sistema',
      now.iso
    );
  } else if (encaixados.length < 8) {
    const freeSlots = 8 - encaixados.length;
    const batch = espera.slice(0, freeSlots);
    let nextPos = encaixados.length + 1;
    for (const item of batch) {
      updateUnitEncaixe.run(now.iso, item.unit_id);
      updateToEncaixado.run(nextPos++, now.iso, item.id);
    }
    addHistoryLog(
      'Abertura das 04h',
      `Abertura diária completou ${batch.length} vaga(s) livre(s) após as 04h.`,
      'Sistema',
      now.iso
    );
  }
}

function runInTransaction<T>(fn: (now: BrasiliaNow, modeInfo: ModeResolution) => T): T {
  const now = getBrasiliaNow();
  db.exec('BEGIN IMMEDIATE');
  try {
    const modeInfo = resolveMode(now);
    reconcileModeTransition(modeInfo.mode, now.iso);
    ensureMadrugadaOpening(modeInfo.mode, now);
    const result = fn(now, modeInfo);
    db.exec('COMMIT');
    return result;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

function promoteOneFromEsperaIfNeeded(nowIso: string, mode: QueueMode): void {
  if (mode !== 'dia_util') return;
  const encaixados = getOrderedEncaixados();
  if (encaixados.length >= 8) return;

  const espera = getOrderedEspera();
  if (espera.length === 0) return;

  const firstWaiting = espera[0];
  const nextPos = encaixados.length + 1;
  db.prepare(
    "UPDATE queue_entries SET status = 'encaixado', position = ?, encaixado_at = ?, is_extra_manual = 0 WHERE id = ?"
  ).run(nextPos, nowIso, firstWaiting.id);
  db.prepare('UPDATE units SET last_encaixe_at = ? WHERE id = ?').run(nowIso, firstWaiting.unit_id);

  addHistoryLog(
    'Encaixe automático',
    `Unidade ${formatUnitCode(firstWaiting.unit_number)} (${firstWaiting.unit_name}) subiu da espera para a vaga ${nextPos}º.`,
    'Sistema',
    nowIso
  );
}

export function getBoardState(actorUnitId: number | null, isAdmin: boolean): BoardState {
  return runInTransaction((now, modeInfo) => {
    const isMadrugadaBlocked = modeInfo.mode === 'dia_util' && now.hour < 4;

    const encaixadosRows = getOrderedEncaixados();
    const esperaRows = getOrderedEspera();
    const plataformaRows = db
      .prepare(
        `SELECT q.id, q.unit_id, q.status, q.position, q.requested_at, q.encaixado_at,
                q.platform_at, q.platform_reason, q.is_extra_manual,
                u.number AS unit_number, u.name AS unit_name, u.last_encaixe_at AS unit_last_encaixe_at
         FROM queue_entries q
         JOIN units u ON u.id = q.unit_id
         WHERE q.status = 'plataforma'
         ORDER BY q.platform_at DESC, q.id DESC`
      )
      .all() as unknown as QueueJoinRow[];

    const allUnits = db
      .prepare('SELECT id, number, name, last_encaixe_at FROM units ORDER BY number ASC')
      .all() as unknown as Array<{ id: number; number: number; name: string; last_encaixe_at: string | null }>;

    const encaixadoUnitIds = new Set(encaixadosRows.map((r) => r.unit_id));
    const esperaUnitIds = new Set(esperaRows.map((r) => r.unit_id));

    const encaixados: EncaixadoItem[] = encaixadosRows.map((row, idx) => ({
      entryId: row.id,
      unitId: row.unit_id,
      unitNumber: row.unit_number,
      unitCode: formatUnitCode(row.unit_number),
      unitName: row.unit_name,
      position: idx + 1,
      requestedAt: row.requested_at,
      encaixadoAt: row.encaixado_at ?? row.requested_at,
      lastEncaixeAt: row.unit_last_encaixe_at ?? row.encaixado_at ?? row.requested_at,
      isExtraManual: row.is_extra_manual === 1,
    }));

    const espera: EsperaItem[] = esperaRows.map((row, idx) => ({
      entryId: row.id,
      unitId: row.unit_id,
      unitNumber: row.unit_number,
      unitCode: formatUnitCode(row.unit_number),
      unitName: row.unit_name,
      position: idx + 1,
      requestedAt: row.requested_at,
      lastEncaixeAt: row.unit_last_encaixe_at,
    }));

    const plataforma: PlataformaItem[] = plataformaRows.map((row) => ({
      entryId: row.id,
      unitId: row.unit_id,
      unitNumber: row.unit_number,
      unitCode: formatUnitCode(row.unit_number),
      unitName: row.unit_name,
      requestedAt: row.requested_at,
      encaixadoAt: row.encaixado_at,
      lastEncaixeAt: row.unit_last_encaixe_at ?? row.encaixado_at,
      platformAt: row.platform_at ?? row.requested_at,
      platformReason: row.platform_reason ?? 'normal',
    }));

    // Encaixadas units are hidden from Cadastro while encaixadas and reappear after entering platform
    const cadastro: CadastroUnitItem[] = allUnits
      .filter((u) => !encaixadoUnitIds.has(u.id))
      .map((u) => ({
        id: u.id,
        number: u.number,
        code: formatUnitCode(u.number),
        name: u.name,
        lastEncaixeAt: u.last_encaixe_at,
        inEspera: esperaUnitIds.has(u.id),
      }));

    let myUnitStatus: BoardState['myUnitStatus'] = null;
    if (actorUnitId !== null) {
      const unit = allUnits.find((u) => u.id === actorUnitId);
      if (unit) {
        const enc = encaixados.find((e) => e.unitId === unit.id);
        const esp = espera.find((e) => e.unitId === unit.id);
        if (enc) {
          const canAdiantar =
            modeInfo.mode === 'dia_util'
              ? true
              : enc.position < encaixados.length;
          myUnitStatus = {
            unitId: unit.id,
            unitNumber: unit.number,
            unitCode: formatUnitCode(unit.number),
            unitName: unit.name,
            status: 'encaixado',
            position: enc.position,
            encaixadoAt: enc.encaixadoAt,
            lastEncaixeAt: unit.last_encaixe_at,
            canEnterPlatform: enc.position === 1,
            canAdiantar,
            canDesistir: modeInfo.mode === 'indiana',
            canMarcarDisponivel: false,
          };
        } else if (esp) {
          myUnitStatus = {
            unitId: unit.id,
            unitNumber: unit.number,
            unitCode: formatUnitCode(unit.number),
            unitName: unit.name,
            status: 'espera',
            position: esp.position,
            encaixadoAt: null,
            lastEncaixeAt: unit.last_encaixe_at,
            canEnterPlatform: false,
            canAdiantar: false,
            canDesistir: true,
            canMarcarDisponivel: false,
          };
        } else {
          myUnitStatus = {
            unitId: unit.id,
            unitNumber: unit.number,
            unitCode: formatUnitCode(unit.number),
            unitName: unit.name,
            status: 'livre',
            position: null,
            encaixadoAt: null,
            lastEncaixeAt: unit.last_encaixe_at,
            canEnterPlatform: false,
            canAdiantar: false,
            canDesistir: false,
            canMarcarDisponivel: true,
          };
        }
      }
    }

    const canAdminManualEncaixe =
      isAdmin && modeInfo.mode === 'dia_util' && encaixados.length === 8;

    return {
      mode: modeInfo.mode,
      autoMode: modeInfo.autoMode,
      isManualMode: modeInfo.isManualMode,
      brasiliaDate: now.dateStr,
      brasiliaTime: now.timeStr,
      brasiliaWeekdayLabel: now.weekdayLabel,
      isMadrugadaBlocked,
      encaixados,
      espera,
      plataforma,
      cadastro,
      myUnitStatus,
      canAdminManualEncaixe,
      serverNow: now.iso,
    };
  });
}

export function driverJoinQueue(unitId: number): void {
  runInTransaction((now, modeInfo) => {
    const unit = db.prepare('SELECT id, number, name FROM units WHERE id = ?').get(unitId) as
      | { id: number; number: number; name: string }
      | undefined;
    if (!unit) throw new QueueRuleError('Unidade não encontrada.', 404);

    const active = db
      .prepare("SELECT id, status FROM queue_entries WHERE unit_id = ? AND status IN ('encaixado', 'espera')")
      .get(unitId) as { id: number; status: string } | undefined;
    if (active) {
      throw new QueueRuleError('Sua unidade já está na fila.', 400);
    }

    const unitLabel = `Unidade ${formatUnitCode(unit.number)} (${unit.name})`;

    if (modeInfo.mode === 'indiana') {
      const encaixados = getOrderedEncaixados();
      const nextPos = encaixados.length + 1;
      db.prepare(
        "INSERT INTO queue_entries (unit_id, status, position, requested_at, encaixado_at) VALUES (?, 'encaixado', ?, ?, ?)"
      ).run(unitId, nextPos, now.iso, now.iso);
      db.prepare('UPDATE units SET last_encaixe_at = ? WHERE id = ?').run(now.iso, unitId);
      addHistoryLog('Encaixe (Fila Indiana)', `${unitLabel} encaixou na posição ${nextPos}º.`, unitLabel, now.iso);
      return;
    }

    // Dia útil
    if (now.hour < 4) {
      db.prepare(
        "INSERT INTO queue_entries (unit_id, status, position, requested_at) VALUES (?, 'espera', NULL, ?)"
      ).run(unitId, now.iso);
      addHistoryLog('Marcação na madrugada', `${unitLabel} marcou disponibilidade e aguarda abertura das 04h.`, unitLabel, now.iso);
      return;
    }

    const encaixados = getOrderedEncaixados();
    if (encaixados.length < 8) {
      const nextPos = encaixados.length + 1;
      db.prepare(
        "INSERT INTO queue_entries (unit_id, status, position, requested_at, encaixado_at) VALUES (?, 'encaixado', ?, ?, ?)"
      ).run(unitId, nextPos, now.iso, now.iso);
      db.prepare('UPDATE units SET last_encaixe_at = ? WHERE id = ?').run(now.iso, unitId);
      addHistoryLog('Encaixe', `${unitLabel} encaixou na vaga ${nextPos}º.`, unitLabel, now.iso);
    } else {
      db.prepare(
        "INSERT INTO queue_entries (unit_id, status, position, requested_at) VALUES (?, 'espera', NULL, ?)"
      ).run(unitId, now.iso);
      addHistoryLog('Lista de espera', `${unitLabel} entrou na lista de espera (8 vagas preenchidas).`, unitLabel, now.iso);
    }
  });
}

export function driverEnterPlatform(unitId: number): void {
  runInTransaction((now, modeInfo) => {
    const encaixados = getOrderedEncaixados();
    if (encaixados.length === 0) {
      throw new QueueRuleError('Não há unidades encaixadas no momento.', 400);
    }

    const first = encaixados[0];
    if (first.unit_id !== unitId) {
      throw new QueueRuleError('Apenas o 1º encaixado pode entrar na plataforma.', 403);
    }

    db.prepare(
      "UPDATE queue_entries SET status = 'plataforma', position = NULL, platform_at = ?, platform_reason = 'normal', is_extra_manual = 0 WHERE id = ?"
    ).run(now.iso, first.id);

    renumberEncaixados();

    const unitLabel = `Unidade ${formatUnitCode(first.unit_number)} (${first.unit_name})`;
    addHistoryLog('Entrada na plataforma', `${unitLabel} entrou na plataforma.`, unitLabel, now.iso);

    promoteOneFromEsperaIfNeeded(now.iso, modeInfo.mode);
  });
}

export function driverAdiantarVez(unitId: number): void {
  runInTransaction((now, modeInfo) => {
    const encaixados = getOrderedEncaixados();
    const index = encaixados.findIndex((e) => e.unit_id === unitId);
    if (index === -1) {
      throw new QueueRuleError('Apenas unidades encaixadas podem adiantar a vez.', 400);
    }

    const current = encaixados[index];
    const unitLabel = `Unidade ${formatUnitCode(current.unit_number)} (${current.unit_name})`;

    if (modeInfo.mode === 'indiana') {
      if (index >= encaixados.length - 1) {
        throw new QueueRuleError('Não há unidade seguinte para trocar de lugar.', 400);
      }
      const next = encaixados[index + 1];
      const posCurrent = index + 1;
      const posNext = index + 2;
      db.prepare('UPDATE queue_entries SET position = ? WHERE id = ?').run(posNext, current.id);
      db.prepare('UPDATE queue_entries SET position = ? WHERE id = ?').run(posCurrent, next.id);
      addHistoryLog(
        'Adiantou a vez (Indiana)',
        `${unitLabel} trocou de lugar com Unidade ${formatUnitCode(next.unit_number)} (${next.unit_name}).`,
        unitLabel,
        now.iso
      );
      return;
    }

    // Dia útil: goes to platform keeping its saved last_encaixe_at (from when it encaixou)
    db.prepare(
      "UPDATE queue_entries SET status = 'plataforma', position = NULL, platform_at = ?, platform_reason = 'adiantou', is_extra_manual = 0 WHERE id = ?"
    ).run(now.iso, current.id);

    renumberEncaixados();

    addHistoryLog(
      'Adiantou a vez',
      `${unitLabel} adiantou a vez e foi para a plataforma mantendo o horário do encaixe.`,
      unitLabel,
      now.iso
    );

    // Only promotes from espera if remaining encaixados < 8 (so leaving from a 9-slot board leaves 8 and promotes nobody)
    promoteOneFromEsperaIfNeeded(now.iso, modeInfo.mode);
  });
}

export function driverDesistir(unitId: number): void {
  runInTransaction((now, modeInfo) => {
    const active = db
      .prepare(
        `SELECT q.id, q.status, u.number AS unit_number, u.name AS unit_name
         FROM queue_entries q
         JOIN units u ON u.id = q.unit_id
         WHERE q.unit_id = ? AND q.status IN ('encaixado', 'espera')`
      )
      .get(unitId) as { id: number; status: 'encaixado' | 'espera'; unit_number: number; unit_name: string } | undefined;

    if (!active) {
      throw new QueueRuleError('Sua unidade não está na fila no momento.', 400);
    }

    if (modeInfo.mode === 'dia_util' && active.status === 'encaixado') {
      throw new QueueRuleError(
        'Quem está entre os encaixados no Dia útil não pode desistir; use "Entrei na plataforma" ou "Adiantou a vez".',
        403
      );
    }

    db.prepare('DELETE FROM queue_entries WHERE id = ?').run(active.id);
    if (active.status === 'encaixado') {
      renumberEncaixados();
    }

    const unitLabel = `Unidade ${formatUnitCode(active.unit_number)} (${active.unit_name})`;
    addHistoryLog(
      'Desistência',
      `${unitLabel} retirou a marcação (${active.status === 'espera' ? 'espera' : 'Fila Indiana'}).`,
      unitLabel,
      now.iso
    );
  });
}

export function adminManualEncaixe(targetUnitId: number): void {
  runInTransaction((now, modeInfo) => {
    if (modeInfo.mode !== 'dia_util') {
      throw new QueueRuleError('Encaixe manual só existe no modo Dia útil.', 400);
    }
    const encaixados = getOrderedEncaixados();
    if (encaixados.length !== 8) {
      throw new QueueRuleError('O encaixe manual só pode ser feito quando as 8 vagas estiverem cheias.', 400);
    }

    const waiting = db
      .prepare(
        `SELECT q.id, u.number AS unit_number, u.name AS unit_name
         FROM queue_entries q
         JOIN units u ON u.id = q.unit_id
         WHERE q.unit_id = ? AND q.status = 'espera'`
      )
      .get(targetUnitId) as { id: number; unit_number: number; unit_name: string } | undefined;

    if (!waiting) {
      throw new QueueRuleError('Esta unidade não está aguardando na lista de espera.', 400);
    }

    db.prepare(
      "UPDATE queue_entries SET status = 'encaixado', position = 9, encaixado_at = ?, is_extra_manual = 1 WHERE id = ?"
    ).run(now.iso, waiting.id);
    db.prepare('UPDATE units SET last_encaixe_at = ? WHERE id = ?').run(now.iso, targetUnitId);

    const unitLabel = `Unidade ${formatUnitCode(waiting.unit_number)} (${waiting.unit_name})`;
    addHistoryLog(
      'Encaixe manual (9ª vaga)',
      `Administrador encaixou manualmente ${unitLabel} na 9ª vaga extra.`,
      'Administrador',
      now.iso
    );
  });
}

export function adminSetMode(requestedMode: 'dia_util' | 'indiana' | 'auto'): void {
  runInTransaction((now) => {
    if (requestedMode === 'auto') {
      setSetting('manual_mode', null);
      setSetting('manual_mode_date', null);
      const autoMode = getAutoModeForWeekday(now.weekday);
      reconcileModeTransition(autoMode, now.iso);
      ensureMadrugadaOpening(autoMode, now);
      addHistoryLog(
        'Modo automático restaurado',
        `Modo voltou para automático (${autoMode === 'dia_util' ? 'Dia útil' : 'Fila Indiana'}).`,
        'Administrador',
        now.iso
      );
      return;
    }

    setSetting('manual_mode', requestedMode);
    setSetting('manual_mode_date', now.dateStr);
    reconcileModeTransition(requestedMode, now.iso);
    ensureMadrugadaOpening(requestedMode, now);
    addHistoryLog(
      'Troca manual de modo',
      `Administrador alterou manualmente para ${requestedMode === 'dia_util' ? 'Dia útil (8 vagas)' : 'Fila Indiana'} até o fim do dia.`,
      'Administrador',
      now.iso
    );
  });
}

export function adminClearBoard(): void {
  runInTransaction((now) => {
    db.prepare('DELETE FROM queue_entries').run();
    addHistoryLog('Limpeza do quadro', 'Administrador limpou todo o quadro (encaixados, espera e plataforma).', 'Administrador', now.iso);
  });
}

export function adminListUnits(): AdminUnitItem[] {
  const units = db
    .prepare('SELECT id, number, name, pin, last_encaixe_at FROM units ORDER BY number ASC')
    .all() as unknown as UnitRow[];
  const activeEntries = db
    .prepare("SELECT unit_id, status FROM queue_entries WHERE status IN ('encaixado', 'espera')")
    .all() as unknown as Array<{ unit_id: number; status: 'encaixado' | 'espera' }>;

  const statusMap = new Map<number, 'encaixado' | 'espera'>();
  for (const e of activeEntries) {
    statusMap.set(e.unit_id, e.status);
  }

  return units.map((u) => ({
    id: u.id,
    number: u.number,
    code: formatUnitCode(u.number),
    name: u.name,
    pin: u.pin,
    lastEncaixeAt: u.last_encaixe_at,
    queueStatus: statusMap.get(u.id) ?? 'disponivel',
  }));
}

export function adminCreateUnit(number: number, name: string, pin: string): AdminUnitItem {
  if (!Number.isInteger(number) || number <= 0 || number > 9999) {
    throw new QueueRuleError('Número da unidade inválido.', 400);
  }
  const cleanName = name.trim();
  if (!cleanName) {
    throw new QueueRuleError('Informe o nome do motorista/unidade.', 400);
  }
  if (!/^\d{4}$/.test(pin)) {
    throw new QueueRuleError('O PIN da unidade deve ter exatamente 4 dígitos numéricos.', 400);
  }

  const existing = db.prepare('SELECT id FROM units WHERE number = ?').get(number) as { id: number } | undefined;
  if (existing) {
    throw new QueueRuleError(`Já existe uma unidade com o número ${formatUnitCode(number)}.`, 409);
  }

  const info = db
    .prepare('INSERT INTO units (number, name, pin, last_encaixe_at) VALUES (?, ?, ?, NULL)')
    .run(number, cleanName, pin);

  const id = Number(info.lastInsertRowid);
  addHistoryLog(
    'Unidade cadastrada',
    `Unidade ${formatUnitCode(number)} (${cleanName}) cadastrada pelo administrador.`,
    'Administrador'
  );

  return {
    id,
    number,
    code: formatUnitCode(number),
    name: cleanName,
    pin,
    lastEncaixeAt: null,
    queueStatus: 'disponivel',
  };
}

export function adminUpdateUnit(unitId: number, number: number, name: string): void {
  if (!Number.isInteger(number) || number <= 0 || number > 9999) {
    throw new QueueRuleError('Número da unidade inválido.', 400);
  }
  const cleanName = name.trim();
  if (!cleanName) {
    throw new QueueRuleError('Informe o nome do motorista/unidade.', 400);
  }

  const current = db.prepare('SELECT id, number, name FROM units WHERE id = ?').get(unitId) as
    | { id: number; number: number; name: string }
    | undefined;
  if (!current) {
    throw new QueueRuleError('Unidade não encontrada.', 404);
  }

  const conflict = db.prepare('SELECT id FROM units WHERE number = ? AND id != ?').get(number, unitId) as
    | { id: number }
    | undefined;
  if (conflict) {
    throw new QueueRuleError(`Já existe outra unidade com o número ${formatUnitCode(number)}.`, 409);
  }

  db.prepare('UPDATE units SET number = ?, name = ? WHERE id = ?').run(number, cleanName, unitId);
  addHistoryLog(
    'Unidade editada',
    `Unidade ${formatUnitCode(current.number)} (${current.name}) atualizada para ${formatUnitCode(number)} (${cleanName}).`,
    'Administrador'
  );
}

export function adminUpdateUnitPin(unitId: number, pin: string): void {
  if (!/^\d{4}$/.test(pin)) {
    throw new QueueRuleError('O PIN da unidade deve ter exatamente 4 dígitos numéricos.', 400);
  }

  const current = db.prepare('SELECT id, number, name FROM units WHERE id = ?').get(unitId) as
    | { id: number; number: number; name: string }
    | undefined;
  if (!current) {
    throw new QueueRuleError('Unidade não encontrada.', 404);
  }

  db.prepare('UPDATE units SET pin = ? WHERE id = ?').run(pin, unitId);
  addHistoryLog(
    'PIN alterado',
    `PIN da Unidade ${formatUnitCode(current.number)} (${current.name}) alterado pelo administrador.`,
    'Administrador'
  );
}

export function adminDeleteUnit(unitId: number): void {
  runInTransaction((now, modeInfo) => {
    const current = db.prepare('SELECT id, number, name FROM units WHERE id = ?').get(unitId) as
      | { id: number; number: number; name: string }
      | undefined;
    if (!current) {
      throw new QueueRuleError('Unidade não encontrada.', 404);
    }

    db.prepare('DELETE FROM units WHERE id = ?').run(unitId);
    renumberEncaixados();
    promoteOneFromEsperaIfNeeded(now.iso, modeInfo.mode);

    addHistoryLog(
      'Unidade removida',
      `Unidade ${formatUnitCode(current.number)} (${current.name}) removida do cadastro.`,
      'Administrador',
      now.iso
    );
  });
}

export function adminListHistory(): HistoryLogItem[] {
  const rows = db
    .prepare('SELECT id, action, details, actor, created_at FROM history_logs ORDER BY id DESC LIMIT 120')
    .all() as unknown as Array<{
    id: number;
    action: string;
    details: string;
    actor: string;
    created_at: string;
  }>;

  return rows.map((r) => ({
    id: r.id,
    action: r.action,
    details: r.details,
    actor: r.actor,
    createdAt: r.created_at,
  }));
}
