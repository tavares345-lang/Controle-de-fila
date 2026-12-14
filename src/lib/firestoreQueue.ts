import type { User as FirebaseUser } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  type Unsubscribe,
} from 'firebase/firestore';
import type {
  AdminStatsSummary,
  AdminUnitItem,
  AuthUser,
  BoardState,
  CadastroUnitItem,
  EncaixadoItem,
  EsperaItem,
  HistoryLogItem,
  PlataformaItem,
  QueueMode,
  TripLogRecord,
} from '../types.ts';
import {
  BOOTSTRAP_ADMIN_EMAIL,
  db,
  handleFirestoreError,
  OperationType,
  sha256Hex,
} from './firebase.ts';
import { formatUnitCode, getBrasiliaNow, type BrasiliaNow } from './timeBr.ts';

export class QueueRuleError extends Error {
  constructor(message: string) {
    super(message);
  }
}

const INITIAL_UNITS: Array<{ number: number; name: string; pin: string }> = [
  { number: 1, name: 'Saulo', pin: '6911' },
  { number: 2, name: 'Fernando - Primo', pin: '7061' },
  { number: 4, name: 'Romulo', pin: '7618' },
  { number: 6, name: 'Luciano', pin: '1640' },
  { number: 9, name: 'Douglas - José Jaime', pin: '1159' },
  { number: 12, name: 'Eustáquio', pin: '5459' },
  { number: 14, name: 'Rogério', pin: '3265' },
  { number: 15, name: 'Tum', pin: '4940' },
  { number: 18, name: 'Leandro', pin: '3269' },
  { number: 20, name: 'Edson', pin: '9582' },
  { number: 22, name: 'Severo', pin: '3694' },
  { number: 23, name: 'Lapinha - Lucas', pin: '6576' },
  { number: 25, name: 'Miltinho', pin: '1520' },
  { number: 26, name: 'Milton', pin: '8334' },
  { number: 27, name: 'Arthur', pin: '8726' },
  { number: 29, name: 'Flávio', pin: '6806' },
  { number: 31, name: 'João Maciel', pin: '4323' },
  { number: 32, name: 'Régio', pin: '8949' },
  { number: 33, name: 'Batata', pin: '5746' },
  { number: 38, name: 'Romário', pin: '5549' },
  { number: 41, name: 'Soldado - Davi', pin: '8159' },
  { number: 42, name: 'Wallace', pin: '8136' },
  { number: 43, name: 'Junior - Leandro', pin: '0413' },
  { number: 47, name: 'Higor', pin: '3558' },
  { number: 50, name: 'Geraldo - Rodrigo', pin: '3868' },
  { number: 55, name: 'Farley', pin: '1974' },
  { number: 56, name: 'Heraldo', pin: '1203' },
  { number: 61, name: 'Sergio', pin: 3495 + '' },
  { number: 65, name: 'Chico', pin: '1132' },
  { number: 67, name: 'Vilson', pin: '9326' },
];

export interface UnitDoc {
  id: string;
  number: number;
  code: string;
  name: string;
  lastEncaixeAt: string | null;
  ownerUid?: string | null;
}

export interface QueueEntryDoc {
  id: string;
  unitId: string;
  unitNumber: number;
  unitCode: string;
  unitName: string;
  status: 'encaixado' | 'espera' | 'plataforma';
  position: number | null;
  requestedAt: string;
  encaixadoAt: string | null;
  lastEncaixeAt: string | null;
  platformAt: string | null;
  platformReason: 'normal' | 'adiantou' | 'abertura_4h' | '';
  isExtraManual: boolean;
}

export interface QueueSettingsDoc {
  manualMode: QueueMode | '';
  manualModeDate: string;
  madrugadaOpenedDate: string;
  lastActiveMode: QueueMode | '';
  seededUnits?: boolean;
}

function makeLogId(): string {
  return `${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
}

function makeQueueEntryId(unitId: string): string {
  return `q_${unitId}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

function getAutoModeForWeekday(weekday: number): QueueMode {
  return weekday === 0 || weekday === 6 ? 'indiana' : 'dia_util';
}

function resolveMode(settings: QueueSettingsDoc, now: BrasiliaNow): {
  mode: QueueMode;
  autoMode: QueueMode;
  isManualMode: boolean;
} {
  const autoMode = getAutoModeForWeekday(now.weekday);
  if (
    settings.manualModeDate === now.dateStr &&
    (settings.manualMode === 'dia_util' || settings.manualMode === 'indiana')
  ) {
    return {
      mode: settings.manualMode,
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

function sortEncaixados(entries: QueueEntryDoc[]): QueueEntryDoc[] {
  return entries
    .filter((e) => e.status === 'encaixado')
    .sort((a, b) => {
      const pa = a.position ?? 9999;
      const pb = b.position ?? 9999;
      if (pa !== pb) return pa - pb;
      return a.requestedAt.localeCompare(b.requestedAt);
    });
}

function sortEspera(entries: QueueEntryDoc[], unitMap: Map<string, UnitDoc>): QueueEntryDoc[] {
  return entries
    .filter((e) => e.status === 'espera')
    .sort((a, b) => {
      const uaLast = unitMap.get(a.unitId)?.lastEncaixeAt ?? a.lastEncaixeAt ?? null;
      const ubLast = unitMap.get(b.unitId)?.lastEncaixeAt ?? b.lastEncaixeAt ?? null;
      if (uaLast === null && ubLast !== null) return -1;
      if (uaLast !== null && ubLast === null) return 1;
      if (uaLast !== null && ubLast !== null && uaLast !== ubLast) {
        return uaLast.localeCompare(ubLast);
      }
      if (a.requestedAt !== b.requestedAt) {
        return a.requestedAt.localeCompare(b.requestedAt);
      }
      return a.unitNumber - b.unitNumber;
    });
}

function sortPlataforma(entries: QueueEntryDoc[]): QueueEntryDoc[] {
  return entries
    .filter((e) => e.status === 'plataforma')
    .sort((a, b) => {
      const pa = a.platformAt ?? a.requestedAt;
      const pb = b.platformAt ?? b.requestedAt;
      return pb.localeCompare(pa);
    });
}

function addHistoryToBatch(
  batch: ReturnType<typeof writeBatch>,
  action: string,
  details: string,
  actor: string,
  createdAt: string,
  unitId?: string
): void {
  const id = makeLogId();
  const payload: Record<string, unknown> = {
    action: action.slice(0, 80),
    details: details.slice(0, 300),
    actor: actor.slice(0, 100),
    createdAt,
    serverTimestamp: serverTimestamp(),
  };
  if (unitId) {
    payload.unitId = unitId;
  }
  batch.set(doc(db, 'historyLogs', id), payload);
}

function computeWaitMinutes(fromIso: string | null | undefined, toIso: string): number {
  if (!fromIso) return 0;
  const fromMs = Date.parse(fromIso);
  const toMs = Date.parse(toIso);
  if (!Number.isFinite(fromMs) || !Number.isFinite(toMs)) return 0;
  const diffMin = Math.round((toMs - fromMs) / 60000);
  return Math.min(100000, Math.max(0, diffMin));
}

function addTripLogToBatch(
  batch: ReturnType<typeof writeBatch>,
  entry: QueueEntryDoc,
  platformAtIso: string,
  platformReason: 'normal' | 'adiantou' | 'abertura_4h',
  actorUnitId?: string
): void {
  const parsedPlatform = new Date(platformAtIso);
  const dateStr = Number.isNaN(parsedPlatform.getTime())
    ? getBrasiliaNow().dateStr
    : getBrasiliaNow(parsedPlatform).dateStr;
  const encaixeRefIso = entry.encaixadoAt ?? platformAtIso;
  const waitToEncaixeMinutes = computeWaitMinutes(entry.requestedAt, encaixeRefIso);
  const waitTotalMinutes = computeWaitMinutes(entry.requestedAt, platformAtIso);

  const payload: Record<string, unknown> = {
    unitId: entry.unitId,
    unitNumber: entry.unitNumber,
    unitCode: entry.unitCode,
    unitName: entry.unitName.slice(0, 60),
    dateStr,
    requestedAt: entry.requestedAt.slice(0, 40),
    encaixadoAt: entry.encaixadoAt ? entry.encaixadoAt.slice(0, 40) : null,
    platformAt: platformAtIso.slice(0, 40),
    platformReason,
    waitToEncaixeMinutes,
    waitTotalMinutes,
    serverTimestamp: serverTimestamp(),
  };
  if (actorUnitId) {
    payload.actorUnitId = actorUnitId.slice(0, 10);
  }
  batch.set(doc(db, 'tripLogs', entry.id), payload);
}

export async function seedInitialDatabaseIfNeeded(user: FirebaseUser): Promise<boolean> {
  const settingsRef = doc(db, 'appConfig', 'queueSettings');
  let settingsSnap;
  try {
    settingsSnap = await getDoc(settingsRef);
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, 'appConfig/queueSettings');
  }

  if (settingsSnap.exists() && settingsSnap.data()?.seededUnits === true) {
    return true;
  }

  const isBootstrap = user.email === BOOTSTRAP_ADMIN_EMAIL && user.emailVerified;
  if (!isBootstrap) {
    // Check if user is an admin doc
    try {
      const adminSnap = await getDoc(doc(db, 'admins', user.uid));
      if (!adminSnap.exists()) {
        return false;
      }
    } catch {
      return false;
    }
  }

  const initialHash = await sha256Hex('fila2026');
  const batch = writeBatch(db);

  for (const unit of INITIAL_UNITS) {
    const unitId = String(unit.number);
    const code = formatUnitCode(unit.number);
    const pinHash = await sha256Hex(`${unit.number}:${unit.pin}`);

    batch.set(doc(db, 'units', unitId), {
      number: unit.number,
      code,
      name: unit.name,
      lastEncaixeAt: null,
      ownerUid: user.uid,
      updatedAt: serverTimestamp(),
    });

    batch.set(doc(db, 'unitSecrets', unitId), {
      unitId,
      number: unit.number,
      pin: unit.pin,
      pinHash,
      ownerUid: user.uid,
      updatedAt: serverTimestamp(),
    });

    batch.set(doc(db, 'pinChallenges', pinHash), {
      unitId,
      number: unit.number,
      ownerUid: user.uid,
      createdAt: serverTimestamp(),
    });
  }

  batch.set(settingsRef, {
    manualMode: '',
    manualModeDate: '',
    madrugadaOpenedDate: '',
    lastActiveMode: '',
    seededUnits: true,
    updatedAt: serverTimestamp(),
  });

  batch.set(doc(db, 'appConfig', 'adminState'), {
    mustChangePassword: true,
    updatedAt: serverTimestamp(),
  });

  batch.set(doc(db, 'adminPasscodes', initialHash), {
    updatedBy: user.uid,
    updatedAt: serverTimestamp(),
  });

  batch.set(doc(db, 'adminSecrets', 'verifier'), {
    passcodeHash: initialHash,
    updatedAt: serverTimestamp(),
  });

  try {
    await batch.commit();
    return true;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'appConfig/queueSettings');
  }
}

export async function loginDriverWithFirestore(
  user: FirebaseUser,
  unitInput: string,
  pinInput: string
): Promise<AuthUser> {
  const cleanUnit = unitInput.trim();
  const cleanPin = pinInput.trim();

  if (!/^\d+$/.test(cleanUnit) || !/^\d{4}$/.test(cleanPin)) {
    throw new QueueRuleError('Unidade, PIN ou senha inválidos.');
  }

  const unitNumber = Number.parseInt(cleanUnit, 10);
  if (!Number.isInteger(unitNumber) || unitNumber <= 0) {
    throw new QueueRuleError('Unidade, PIN ou senha inválidos.');
  }

  const seeded = await seedInitialDatabaseIfNeeded(user);
  if (!seeded) {
    throw new QueueRuleError(
      'O sistema ainda está aguardando a primeira inicialização pelo administrador.'
    );
  }

  // Find unit by number
  const unitsQ = query(collection(db, 'units'), where('number', '==', unitNumber), limit(1));
  let unitsSnap;
  try {
    unitsSnap = await getDocs(unitsQ);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'units');
  }

  if (unitsSnap.empty) {
    throw new QueueRuleError('Unidade, PIN ou senha inválidos.');
  }

  const unitDoc = unitsSnap.docs[0];
  const unitData = unitDoc.data();
  const unitId = unitDoc.id;
  const pinHash = await sha256Hex(`${unitNumber}:${cleanPin}`);

  try {
    await setDoc(doc(db, 'driverSessions', user.uid), {
      uid: user.uid,
      unitId,
      pinHash,
      updatedAt: serverTimestamp(),
    });
  } catch {
    throw new QueueRuleError('Unidade, PIN ou senha inválidos.');
  }

  return {
    role: 'driver',
    unitId,
    unitNumber: Number(unitData.number),
    unitCode: String(unitData.code),
    unitName: String(unitData.name),
  };
}

export async function registerDriverUnitWithFirestore(
  user: FirebaseUser,
  unitInput: string,
  nameInput: string,
  pinInput: string
): Promise<AuthUser> {
  const cleanUnit = unitInput.trim();
  const cleanName = nameInput.trim();
  const cleanPin = pinInput.trim();

  if (!/^\d+$/.test(cleanUnit)) {
    throw new QueueRuleError('Informe um número de unidade válido.');
  }
  const unitNumber = Number.parseInt(cleanUnit, 10);
  if (!Number.isInteger(unitNumber) || unitNumber <= 0 || unitNumber > 9999) {
    throw new QueueRuleError('Número da unidade deve estar entre 1 e 9999.');
  }
  if (!cleanName || cleanName.length > 60) {
    throw new QueueRuleError('Informe o nome do motorista ou da unidade (até 60 caracteres).');
  }
  if (!/^\d{4}$/.test(cleanPin)) {
    throw new QueueRuleError('O PIN da unidade deve ter exatamente 4 dígitos numéricos.');
  }

  const seeded = await seedInitialDatabaseIfNeeded(user);
  if (!seeded) {
    throw new QueueRuleError(
      'O sistema ainda está aguardando a primeira inicialização pelo administrador.'
    );
  }

  const existingQ = query(collection(db, 'units'), where('number', '==', unitNumber), limit(1));
  const existingSnap = await getDocs(existingQ);
  if (!existingSnap.empty) {
    throw new QueueRuleError(`Já existe uma unidade com o número ${formatUnitCode(unitNumber)}.`);
  }

  const unitId = String(unitNumber);
  const existingById = await getDoc(doc(db, 'units', unitId));
  if (existingById.exists()) {
    throw new QueueRuleError(`Já existe uma unidade com o número ${formatUnitCode(unitNumber)}.`);
  }

  const code = formatUnitCode(unitNumber);
  const pinHash = await sha256Hex(`${unitNumber}:${cleanPin}`);
  const nowIso = new Date().toISOString();

  const batch = writeBatch(db);
  batch.set(doc(db, 'units', unitId), {
    number: unitNumber,
    code,
    name: cleanName,
    lastEncaixeAt: null,
    ownerUid: user.uid,
    updatedAt: serverTimestamp(),
  });
  batch.set(doc(db, 'unitSecrets', unitId), {
    unitId,
    number: unitNumber,
    pin: cleanPin,
    pinHash,
    ownerUid: user.uid,
    updatedAt: serverTimestamp(),
  });
  batch.set(doc(db, 'pinChallenges', pinHash), {
    unitId,
    number: unitNumber,
    ownerUid: user.uid,
    createdAt: serverTimestamp(),
  });

  try {
    await batch.commit();
    await setDoc(doc(db, 'driverSessions', user.uid), {
      uid: user.uid,
      unitId,
      pinHash,
      updatedAt: serverTimestamp(),
    });
    const historyBatch = writeBatch(db);
    addHistoryToBatch(
      historyBatch,
      'Unidade cadastrada',
      `Unidade ${code} (${cleanName}) cadastrada.`,
      `Unidade ${code} (${cleanName})`,
      nowIso,
      unitId
    );
    await historyBatch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `units/${unitId}`);
  }

  return {
    role: 'driver',
    unitId,
    unitNumber,
    unitCode: code,
    unitName: cleanName,
  };
}

export async function loginAdminWithFirestore(
  user: FirebaseUser,
  usernameInput: string,
  passwordInput: string
): Promise<AuthUser> {
  if (usernameInput.trim().toLowerCase() !== 'admin' || !passwordInput) {
    throw new QueueRuleError('Unidade, PIN ou senha inválidos.');
  }

  await seedInitialDatabaseIfNeeded(user);

  const passcodeHash = await sha256Hex(passwordInput);

  // If bootstrap email, verify against adminSecrets/verifier so wrong password is still refused!
  if (user.email === BOOTSTRAP_ADMIN_EMAIL && user.emailVerified) {
    try {
      const verifierSnap = await getDoc(doc(db, 'adminSecrets', 'verifier'));
      if (verifierSnap.exists() && verifierSnap.data()?.passcodeHash !== passcodeHash) {
        throw new QueueRuleError('Unidade, PIN ou senha inválidos.');
      }
    } catch (err) {
      if (err instanceof QueueRuleError) throw err;
    }
  }

  try {
    await setDoc(doc(db, 'admins', user.uid), {
      uid: user.uid,
      passcodeHash,
      grantedAt: serverTimestamp(),
    });
  } catch {
    throw new QueueRuleError('Unidade, PIN ou senha inválidos.');
  }

  let mustChangePassword = false;
  try {
    const adminStateSnap = await getDoc(doc(db, 'appConfig', 'adminState'));
    if (adminStateSnap.exists()) {
      mustChangePassword = adminStateSnap.data()?.mustChangePassword === true;
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, 'appConfig/adminState');
  }

  return {
    role: 'admin',
    mustChangePassword,
  };
}

export async function changeAdminPasswordWithFirestore(
  user: FirebaseUser,
  newPassword: string,
  currentPassword?: string
): Promise<AuthUser> {
  if (newPassword.length < 6) {
    throw new QueueRuleError('A nova senha deve ter pelo menos 6 caracteres.');
  }

  const adminStateSnap = await getDoc(doc(db, 'appConfig', 'adminState'));
  const mustChange = adminStateSnap.exists() && adminStateSnap.data()?.mustChangePassword === true;

  if (mustChange && newPassword === 'fila2026') {
    throw new QueueRuleError('Escolha uma senha diferente da senha inicial padrão.');
  }

  const verifierSnap = await getDoc(doc(db, 'adminSecrets', 'verifier'));
  const oldHash = verifierSnap.exists()
    ? String(verifierSnap.data()?.passcodeHash ?? '')
    : await sha256Hex('fila2026');

  if (!mustChange) {
    if (!currentPassword) {
      throw new QueueRuleError('Senha atual incorreta.');
    }
    const providedHash = await sha256Hex(currentPassword);
    if (providedHash !== oldHash) {
      throw new QueueRuleError('Senha atual incorreta.');
    }
  }

  const newHash = await sha256Hex(newPassword);
  const nowIso = new Date().toISOString();
  const batch = writeBatch(db);

  if (oldHash && oldHash !== newHash) {
    batch.delete(doc(db, 'adminPasscodes', oldHash));
  }
  batch.set(doc(db, 'adminPasscodes', newHash), {
    updatedBy: user.uid,
    updatedAt: serverTimestamp(),
  });
  batch.set(doc(db, 'adminSecrets', 'verifier'), {
    passcodeHash: newHash,
    updatedAt: serverTimestamp(),
  });
  batch.set(doc(db, 'appConfig', 'adminState'), {
    mustChangePassword: false,
    updatedAt: serverTimestamp(),
  });
  addHistoryToBatch(
    batch,
    'Senha do administrador alterada',
    'Administrador atualizou a senha de acesso.',
    'Administrador',
    nowIso
  );

  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'adminPasscodes');
  }

  return {
    role: 'admin',
    mustChangePassword: false,
  };
}

export async function clearDriverSessionIfAny(user: FirebaseUser | null): Promise<void> {
  if (!user) return;
  try {
    await deleteDoc(doc(db, 'driverSessions', user.uid));
  } catch {
    // Ignore cleanup errors on logout
  }
}

async function fetchSnapshotState(): Promise<{
  units: UnitDoc[];
  entries: QueueEntryDoc[];
  settings: QueueSettingsDoc;
}> {
  const [unitsSnap, entriesSnap, settingsSnap] = await Promise.all([
    getDocs(query(collection(db, 'units'), limit(500))),
    getDocs(query(collection(db, 'queueEntries'), limit(500))),
    getDoc(doc(db, 'appConfig', 'queueSettings')),
  ]);

  const units: UnitDoc[] = unitsSnap.docs.map((d) => {
    const data = d.data();
    return {
      id: d.id,
      number: Number(data.number),
      code: String(data.code),
      name: String(data.name),
      lastEncaixeAt: typeof data.lastEncaixeAt === 'string' && data.lastEncaixeAt ? data.lastEncaixeAt : null,
      ownerUid: typeof data.ownerUid === 'string' ? data.ownerUid : null,
    };
  });
  units.sort((a, b) => a.number - b.number);

  const entries: QueueEntryDoc[] = entriesSnap.docs.map((d) => {
    const data = d.data();
    return {
      id: d.id,
      unitId: String(data.unitId),
      unitNumber: Number(data.unitNumber),
      unitCode: String(data.unitCode),
      unitName: String(data.unitName),
      status: data.status as QueueEntryDoc['status'],
      position: typeof data.position === 'number' ? data.position : null,
      requestedAt: String(data.requestedAt),
      encaixadoAt: typeof data.encaixadoAt === 'string' && data.encaixadoAt ? data.encaixadoAt : null,
      lastEncaixeAt: typeof data.lastEncaixeAt === 'string' && data.lastEncaixeAt ? data.lastEncaixeAt : null,
      platformAt: typeof data.platformAt === 'string' && data.platformAt ? data.platformAt : null,
      platformReason: (data.platformReason as QueueEntryDoc['platformReason']) ?? '',
      isExtraManual: data.isExtraManual === true,
    };
  });

  const sData = settingsSnap.exists() ? settingsSnap.data() : {};
  const settings: QueueSettingsDoc = {
    manualMode: (sData?.manualMode as QueueMode | '') ?? '',
    manualModeDate: String(sData?.manualModeDate ?? ''),
    madrugadaOpenedDate: String(sData?.madrugadaOpenedDate ?? ''),
    lastActiveMode: (sData?.lastActiveMode as QueueMode | '') ?? '',
    seededUnits: sData?.seededUnits === true,
  };

  return { units, entries, settings };
}

function applyReconcileAndMadrugadaToBatch(
  batch: ReturnType<typeof writeBatch>,
  units: UnitDoc[],
  entries: QueueEntryDoc[],
  settings: QueueSettingsDoc,
  now: BrasiliaNow,
  actorUnitId?: string
): { mode: QueueMode; autoMode: QueueMode; isManualMode: boolean; changed: boolean } {
  const unitMap = new Map<string, UnitDoc>(units.map((u) => [u.id, u]));
  const modeInfo = resolveMode(settings, now);
  let changed = false;

  // 1. Reconcile mode transitions (Indiana <-> Dia útil)
  if (settings.lastActiveMode !== modeInfo.mode) {
    if (settings.lastActiveMode === 'indiana' && modeInfo.mode === 'dia_util') {
      const encaixados = sortEncaixados(entries);
      if (encaixados.length > 8) {
        for (let i = 8; i < encaixados.length; i++) {
          const item = encaixados[i];
          item.status = 'espera';
          item.position = null;
          item.isExtraManual = false;
          batch.update(doc(db, 'queueEntries', item.id), {
            status: 'espera',
            position: null,
            isExtraManual: false,
            updatedAt: serverTimestamp(),
          });
        }
        for (let i = 0; i < 8; i++) {
          if (encaixados[i].position !== i + 1) {
            encaixados[i].position = i + 1;
            batch.update(doc(db, 'queueEntries', encaixados[i].id), {
              position: i + 1,
              updatedAt: serverTimestamp(),
            });
          }
        }
        addHistoryToBatch(
          batch,
          'Transição de modo',
          'Fila Indiana voltou para Dia útil: 8 primeiros mantidos encaixados e demais movidos para espera.',
          'Sistema',
          now.iso,
          actorUnitId
        );
      }
    } else if (settings.lastActiveMode === 'dia_util' && modeInfo.mode === 'indiana') {
      const espera = sortEspera(entries, unitMap);
      if (espera.length > 0) {
        const encaixados = sortEncaixados(entries);
        let nextPos = encaixados.length + 1;
        for (const item of espera) {
          const encAt = item.encaixadoAt ?? now.iso;
          item.status = 'encaixado';
          item.position = nextPos;
          item.encaixadoAt = encAt;
          item.lastEncaixeAt = now.iso;
          batch.update(doc(db, 'queueEntries', item.id), {
            status: 'encaixado',
            position: nextPos,
            encaixadoAt: encAt,
            lastEncaixeAt: now.iso,
            updatedAt: serverTimestamp(),
          });
          batch.update(doc(db, 'units', item.unitId), {
            lastEncaixeAt: now.iso,
            updatedAt: serverTimestamp(),
          });
          const u = unitMap.get(item.unitId);
          if (u) u.lastEncaixeAt = now.iso;
          nextPos += 1;
        }
        addHistoryToBatch(
          batch,
          'Transição de modo',
          `Dia útil mudou para Fila Indiana: ${espera.length} unidade(s) da espera encaixadas na ordem.`,
          'Sistema',
          now.iso,
          actorUnitId
        );
      }
    }

    batch.update(doc(db, 'appConfig', 'queueSettings'), {
      lastActiveMode: modeInfo.mode,
      updatedAt: serverTimestamp(),
    });
    settings.lastActiveMode = modeInfo.mode;
    changed = true;
  }

  // 2. Madrugada 04h opening (once per day when Dia útil & hour >= 4)
  if (modeInfo.mode === 'dia_util' && now.hour >= 4 && settings.madrugadaOpenedDate !== now.dateStr) {
    batch.update(doc(db, 'appConfig', 'queueSettings'), {
      madrugadaOpenedDate: now.dateStr,
      updatedAt: serverTimestamp(),
    });
    settings.madrugadaOpenedDate = now.dateStr;
    changed = true;

    const encaixados = sortEncaixados(entries);
    const espera = sortEspera(entries, unitMap);
    if (espera.length > 0) {
      if (encaixados.length === 0) {
        const batchList = espera.slice(0, 10);
        batchList.forEach((item, idx) => {
          const u = unitMap.get(item.unitId);
          if (u) u.lastEncaixeAt = now.iso;
          batch.update(doc(db, 'units', item.unitId), {
            lastEncaixeAt: now.iso,
            updatedAt: serverTimestamp(),
          });

          if (idx < 2) {
            item.status = 'plataforma';
            item.position = null;
            item.encaixadoAt = now.iso;
            item.lastEncaixeAt = now.iso;
            item.platformAt = now.iso;
            item.platformReason = 'abertura_4h';
            item.isExtraManual = false;
            batch.update(doc(db, 'queueEntries', item.id), {
              status: 'plataforma',
              position: null,
              encaixadoAt: now.iso,
              lastEncaixeAt: now.iso,
              platformAt: now.iso,
              platformReason: 'abertura_4h',
              isExtraManual: false,
              updatedAt: serverTimestamp(),
            });
            addTripLogToBatch(batch, item, now.iso, 'abertura_4h', actorUnitId);
          } else {
            item.status = 'encaixado';
            item.position = idx - 1;
            item.encaixadoAt = now.iso;
            item.lastEncaixeAt = now.iso;
            item.isExtraManual = false;
            batch.update(doc(db, 'queueEntries', item.id), {
              status: 'encaixado',
              position: idx - 1,
              encaixadoAt: now.iso,
              lastEncaixeAt: now.iso,
              isExtraManual: false,
              updatedAt: serverTimestamp(),
            });
          }
        });
        const toPlatform = Math.min(2, batchList.length);
        const toEncaixado = Math.max(0, batchList.length - 2);
        addHistoryToBatch(
          batch,
          'Abertura das 04h',
          `Abertura diária executada: ${toPlatform} unidade(s) direto para plataforma e ${toEncaixado} encaixada(s).`,
          'Sistema',
          now.iso,
          actorUnitId
        );
      } else if (encaixados.length < 8) {
        const freeSlots = 8 - encaixados.length;
        const batchList = espera.slice(0, freeSlots);
        let nextPos = encaixados.length + 1;
        for (const item of batchList) {
          const u = unitMap.get(item.unitId);
          if (u) u.lastEncaixeAt = now.iso;
          item.status = 'encaixado';
          item.position = nextPos;
          item.encaixadoAt = now.iso;
          item.lastEncaixeAt = now.iso;
          item.isExtraManual = false;
          batch.update(doc(db, 'units', item.unitId), {
            lastEncaixeAt: now.iso,
            updatedAt: serverTimestamp(),
          });
          batch.update(doc(db, 'queueEntries', item.id), {
            status: 'encaixado',
            position: nextPos,
            encaixadoAt: now.iso,
            lastEncaixeAt: now.iso,
            isExtraManual: false,
            updatedAt: serverTimestamp(),
          });
          nextPos += 1;
        }
        addHistoryToBatch(
          batch,
          'Abertura das 04h',
          `Abertura diária completou ${batchList.length} vaga(s) livre(s) após as 04h.`,
          'Sistema',
          now.iso,
          actorUnitId
        );
      }
    }
  }

  return { ...modeInfo, changed };
}

function buildBoardState(
  units: UnitDoc[],
  entries: QueueEntryDoc[],
  settings: QueueSettingsDoc,
  authUser: AuthUser,
  now: BrasiliaNow
): BoardState {
  const modeInfo = resolveMode(settings, now);
  const isMadrugadaBlocked = modeInfo.mode === 'dia_util' && now.hour < 4;

  const unitMap = new Map<string, UnitDoc>(units.map((u) => [u.id, u]));
  const encaixadosRows = sortEncaixados(entries);
  const esperaRows = sortEspera(entries, unitMap);
  const plataformaRows = sortPlataforma(entries);

  const encaixadoUnitIds = new Set(encaixadosRows.map((r) => r.unitId));
  const esperaUnitIds = new Set(esperaRows.map((r) => r.unitId));

  const encaixados: EncaixadoItem[] = encaixadosRows.map((row, idx) => ({
    entryId: row.id,
    unitId: row.unitId,
    unitNumber: row.unitNumber,
    unitCode: row.unitCode,
    unitName: row.unitName,
    position: idx + 1,
    requestedAt: row.requestedAt,
    encaixadoAt: row.encaixadoAt ?? row.requestedAt,
    lastEncaixeAt: unitMap.get(row.unitId)?.lastEncaixeAt ?? row.encaixadoAt ?? row.requestedAt,
    isExtraManual: row.isExtraManual,
  }));

  const espera: EsperaItem[] = esperaRows.map((row, idx) => ({
    entryId: row.id,
    unitId: row.unitId,
    unitNumber: row.unitNumber,
    unitCode: row.unitCode,
    unitName: row.unitName,
    position: idx + 1,
    requestedAt: row.requestedAt,
    lastEncaixeAt: unitMap.get(row.unitId)?.lastEncaixeAt ?? null,
  }));

  const plataforma: PlataformaItem[] = plataformaRows.map((row) => ({
    entryId: row.id,
    unitId: row.unitId,
    unitNumber: row.unitNumber,
    unitCode: row.unitCode,
    unitName: row.unitName,
    requestedAt: row.requestedAt,
    encaixadoAt: row.encaixadoAt,
    lastEncaixeAt: unitMap.get(row.unitId)?.lastEncaixeAt ?? row.encaixadoAt,
    platformAt: row.platformAt ?? row.requestedAt,
    platformReason:
      row.platformReason === 'adiantou' || row.platformReason === 'abertura_4h'
        ? row.platformReason
        : 'normal',
  }));

  const cadastro: CadastroUnitItem[] = units
    .filter((u) => !encaixadoUnitIds.has(u.id))
    .map((u) => ({
      id: u.id,
      number: u.number,
      code: u.code,
      name: u.name,
      lastEncaixeAt: u.lastEncaixeAt,
      inEspera: esperaUnitIds.has(u.id),
    }));

  let myUnitStatus: BoardState['myUnitStatus'] = null;
  if (authUser.role === 'driver' && authUser.unitId) {
    const unit = unitMap.get(authUser.unitId);
    if (unit) {
      const enc = encaixados.find((e) => e.unitId === unit.id);
      const esp = espera.find((e) => e.unitId === unit.id);
      if (enc) {
        const canAdiantar = modeInfo.mode === 'dia_util' ? true : enc.position < encaixados.length;
        myUnitStatus = {
          unitId: unit.id,
          unitNumber: unit.number,
          unitCode: unit.code,
          unitName: unit.name,
          status: 'encaixado',
          position: enc.position,
          encaixadoAt: enc.encaixadoAt,
          lastEncaixeAt: unit.lastEncaixeAt,
          canEnterPlatform: enc.position === 1,
          canAdiantar,
          canDesistir: modeInfo.mode === 'indiana',
          canMarcarDisponivel: false,
        };
      } else if (esp) {
        myUnitStatus = {
          unitId: unit.id,
          unitNumber: unit.number,
          unitCode: unit.code,
          unitName: unit.name,
          status: 'espera',
          position: esp.position,
          encaixadoAt: null,
          lastEncaixeAt: unit.lastEncaixeAt,
          canEnterPlatform: false,
          canAdiantar: false,
          canDesistir: true,
          canMarcarDisponivel: false,
        };
      } else {
        myUnitStatus = {
          unitId: unit.id,
          unitNumber: unit.number,
          unitCode: unit.code,
          unitName: unit.name,
          status: 'livre',
          position: null,
          encaixadoAt: null,
          lastEncaixeAt: unit.lastEncaixeAt,
          canEnterPlatform: false,
          canAdiantar: false,
          canDesistir: false,
          canMarcarDisponivel: true,
        };
      }
    }
  }

  const canAdminManualEncaixe =
    authUser.role === 'admin' && modeInfo.mode === 'dia_util' && encaixados.length === 8;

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
}

export function subscribeBoardFirestore(
  authUser: AuthUser,
  onData: (board: BoardState) => void,
  onError: (err: unknown) => void
): Unsubscribe {
  let units: UnitDoc[] = [];
  let entries: QueueEntryDoc[] = [];
  let settings: QueueSettingsDoc = {
    manualMode: '',
    manualModeDate: '',
    madrugadaOpenedDate: '',
    lastActiveMode: '',
  };
  let gotUnits = false;
  let gotEntries = false;
  let gotSettings = false;
  let reconcileInFlight = false;
  let lastReconcileSignature = '';

  const emitIfReady = () => {
    if (!gotUnits || !gotEntries || !gotSettings) return;
    const now = getBrasiliaNow();
    const modeInfo = resolveMode(settings, now);
    const needsMadrugada =
      modeInfo.mode === 'dia_util' && now.hour >= 4 && settings.madrugadaOpenedDate !== now.dateStr;
    const needsModeReconcile = settings.lastActiveMode !== modeInfo.mode;

    if ((needsMadrugada || needsModeReconcile) && !reconcileInFlight) {
      const sig = `${now.dateStr}:${modeInfo.mode}:${settings.madrugadaOpenedDate}:${settings.lastActiveMode}`;
      if (sig !== lastReconcileSignature) {
        lastReconcileSignature = sig;
        reconcileInFlight = true;
        reconcileBoardClockFirestore(authUser.role === 'driver' ? authUser.unitId : undefined)
          .catch(() => {})
          .finally(() => {
            reconcileInFlight = false;
          });
      }
    }

    onData(buildBoardState(units, entries, settings, authUser, now));
  };

  const unsubUnits = onSnapshot(
    query(collection(db, 'units'), limit(500)),
    (snap) => {
      units = snap.docs
        .map((d) => {
          const data = d.data();
          return {
            id: d.id,
            number: Number(data.number),
            code: String(data.code),
            name: String(data.name),
            lastEncaixeAt:
              typeof data.lastEncaixeAt === 'string' && data.lastEncaixeAt
                ? data.lastEncaixeAt
                : null,
            ownerUid: typeof data.ownerUid === 'string' ? data.ownerUid : null,
          };
        })
        .sort((a, b) => a.number - b.number);
      gotUnits = true;
      emitIfReady();
    },
    (err) => {
      onError(err);
      handleFirestoreError(err, OperationType.LIST, 'units');
    }
  );

  const unsubEntries = onSnapshot(
    query(collection(db, 'queueEntries'), limit(500)),
    (snap) => {
      entries = snap.docs.map((d) => {
        const data = d.data();
        return {
          id: d.id,
          unitId: String(data.unitId),
          unitNumber: Number(data.unitNumber),
          unitCode: String(data.unitCode),
          unitName: String(data.unitName),
          status: data.status as QueueEntryDoc['status'],
          position: typeof data.position === 'number' ? data.position : null,
          requestedAt: String(data.requestedAt),
          encaixadoAt:
            typeof data.encaixadoAt === 'string' && data.encaixadoAt ? data.encaixadoAt : null,
          lastEncaixeAt:
            typeof data.lastEncaixeAt === 'string' && data.lastEncaixeAt
              ? data.lastEncaixeAt
              : null,
          platformAt:
            typeof data.platformAt === 'string' && data.platformAt ? data.platformAt : null,
          platformReason: (data.platformReason as QueueEntryDoc['platformReason']) ?? '',
          isExtraManual: data.isExtraManual === true,
        };
      });
      gotEntries = true;
      emitIfReady();
    },
    (err) => {
      onError(err);
      handleFirestoreError(err, OperationType.LIST, 'queueEntries');
    }
  );

  const unsubSettings = onSnapshot(
    doc(db, 'appConfig', 'queueSettings'),
    (snap) => {
      const sData = snap.exists() ? snap.data() : {};
      settings = {
        manualMode: (sData?.manualMode as QueueMode | '') ?? '',
        manualModeDate: String(sData?.manualModeDate ?? ''),
        madrugadaOpenedDate: String(sData?.madrugadaOpenedDate ?? ''),
        lastActiveMode: (sData?.lastActiveMode as QueueMode | '') ?? '',
        seededUnits: sData?.seededUnits === true,
      };
      gotSettings = true;
      emitIfReady();
    },
    (err) => {
      onError(err);
      handleFirestoreError(err, OperationType.GET, 'appConfig/queueSettings');
    }
  );

  // Refresh clock-dependent displays (e.g., Brasília minute & 04h opening) every 15s without extra Firestore reads
  const clockTimer = window.setInterval(() => {
    emitIfReady();
  }, 15000);

  return () => {
    window.clearInterval(clockTimer);
    unsubUnits();
    unsubEntries();
    unsubSettings();
  };
}

async function reconcileBoardClockFirestore(actorUnitId?: string): Promise<void> {
  const now = getBrasiliaNow();
  const { units, entries, settings } = await fetchSnapshotState();
  const batch = writeBatch(db);
  const res = applyReconcileAndMadrugadaToBatch(batch, units, entries, settings, now, actorUnitId);
  if (res.changed) {
    await batch.commit();
  }
}

function promoteOneFromEsperaInBatch(
  batch: ReturnType<typeof writeBatch>,
  entries: QueueEntryDoc[],
  units: UnitDoc[],
  nowIso: string,
  mode: QueueMode,
  actorUnitId?: string
): void {
  if (mode !== 'dia_util') return;
  const encaixados = sortEncaixados(entries);
  if (encaixados.length >= 8) return;

  const unitMap = new Map<string, UnitDoc>(units.map((u) => [u.id, u]));
  const espera = sortEspera(entries, unitMap);
  if (espera.length === 0) return;

  const firstWaiting = espera[0];
  const nextPos = encaixados.length + 1;
  firstWaiting.status = 'encaixado';
  firstWaiting.position = nextPos;
  firstWaiting.encaixadoAt = nowIso;
  firstWaiting.lastEncaixeAt = nowIso;
  firstWaiting.isExtraManual = false;

  batch.update(doc(db, 'queueEntries', firstWaiting.id), {
    status: 'encaixado',
    position: nextPos,
    encaixadoAt: nowIso,
    lastEncaixeAt: nowIso,
    isExtraManual: false,
    updatedAt: serverTimestamp(),
  });
  batch.update(doc(db, 'units', firstWaiting.unitId), {
    lastEncaixeAt: nowIso,
    updatedAt: serverTimestamp(),
  });

  addHistoryToBatch(
    batch,
    'Encaixe automático',
    `Unidade ${firstWaiting.unitCode} (${firstWaiting.unitName}) subiu da espera para a vaga ${nextPos}º.`,
    'Sistema',
    nowIso,
    actorUnitId ?? firstWaiting.unitId
  );
}

export async function driverJoinQueueFirestore(unitId: string): Promise<void> {
  const now = getBrasiliaNow();
  const { units, entries, settings } = await fetchSnapshotState();
  const unit = units.find((u) => u.id === unitId);
  if (!unit) throw new QueueRuleError('Unidade não encontrada.');

  const active = entries.find(
    (e) => e.unitId === unitId && (e.status === 'encaixado' || e.status === 'espera')
  );
  if (active) {
    throw new QueueRuleError('Sua unidade já está na fila.');
  }

  const batch = writeBatch(db);
  const modeInfo = applyReconcileAndMadrugadaToBatch(batch, units, entries, settings, now, unitId);
  const unitLabel = `Unidade ${unit.code} (${unit.name})`;
  const newEntryId = makeQueueEntryId(unitId);

  if (modeInfo.mode === 'indiana') {
    const encaixados = sortEncaixados(entries);
    const nextPos = encaixados.length + 1;
    batch.set(doc(db, 'queueEntries', newEntryId), {
      unitId,
      unitNumber: unit.number,
      unitCode: unit.code,
      unitName: unit.name,
      status: 'encaixado',
      position: nextPos,
      requestedAt: now.iso,
      encaixadoAt: now.iso,
      lastEncaixeAt: now.iso,
      platformAt: null,
      platformReason: '',
      isExtraManual: false,
      updatedAt: serverTimestamp(),
    });
    batch.update(doc(db, 'units', unitId), {
      lastEncaixeAt: now.iso,
      updatedAt: serverTimestamp(),
    });
    addHistoryToBatch(
      batch,
      'Encaixe (Fila Indiana)',
      `${unitLabel} encaixou na posição ${nextPos}º.`,
      unitLabel,
      now.iso,
      unitId
    );
  } else if (now.hour < 4) {
    batch.set(doc(db, 'queueEntries', newEntryId), {
      unitId,
      unitNumber: unit.number,
      unitCode: unit.code,
      unitName: unit.name,
      status: 'espera',
      position: null,
      requestedAt: now.iso,
      encaixadoAt: null,
      lastEncaixeAt: unit.lastEncaixeAt,
      platformAt: null,
      platformReason: '',
      isExtraManual: false,
      updatedAt: serverTimestamp(),
    });
    addHistoryToBatch(
      batch,
      'Marcação na madrugada',
      `${unitLabel} marcou disponibilidade e aguarda abertura das 04h.`,
      unitLabel,
      now.iso,
      unitId
    );
  } else {
    const encaixados = sortEncaixados(entries);
    if (encaixados.length < 8) {
      const nextPos = encaixados.length + 1;
      batch.set(doc(db, 'queueEntries', newEntryId), {
        unitId,
        unitNumber: unit.number,
        unitCode: unit.code,
        unitName: unit.name,
        status: 'encaixado',
        position: nextPos,
        requestedAt: now.iso,
        encaixadoAt: now.iso,
        lastEncaixeAt: now.iso,
        platformAt: null,
        platformReason: '',
        isExtraManual: false,
        updatedAt: serverTimestamp(),
      });
      batch.update(doc(db, 'units', unitId), {
        lastEncaixeAt: now.iso,
        updatedAt: serverTimestamp(),
      });
      addHistoryToBatch(
        batch,
        'Encaixe',
        `${unitLabel} encaixou na vaga ${nextPos}º.`,
        unitLabel,
        now.iso,
        unitId
      );
    } else {
      batch.set(doc(db, 'queueEntries', newEntryId), {
        unitId,
        unitNumber: unit.number,
        unitCode: unit.code,
        unitName: unit.name,
        status: 'espera',
        position: null,
        requestedAt: now.iso,
        encaixadoAt: null,
        lastEncaixeAt: unit.lastEncaixeAt,
        platformAt: null,
        platformReason: '',
        isExtraManual: false,
        updatedAt: serverTimestamp(),
      });
      addHistoryToBatch(
        batch,
        'Lista de espera',
        `${unitLabel} entrou na lista de espera (8 vagas preenchidas).`,
        unitLabel,
        now.iso,
        unitId
      );
    }
  }

  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'queueEntries');
  }
}

export async function driverEnterPlatformFirestore(unitId: string): Promise<void> {
  const now = getBrasiliaNow();
  const { units, entries, settings } = await fetchSnapshotState();
  const batch = writeBatch(db);
  const modeInfo = applyReconcileAndMadrugadaToBatch(batch, units, entries, settings, now, unitId);

  const encaixados = sortEncaixados(entries);
  if (encaixados.length === 0) {
    throw new QueueRuleError('Não há unidades encaixadas no momento.');
  }

  const first = encaixados[0];
  if (first.unitId !== unitId) {
    throw new QueueRuleError('Apenas o 1º encaixado pode entrar na plataforma.');
  }

  first.status = 'plataforma';
  first.position = null;
  first.platformAt = now.iso;
  first.platformReason = 'normal';
  first.isExtraManual = false;

  batch.update(doc(db, 'queueEntries', first.id), {
    status: 'plataforma',
    position: null,
    platformAt: now.iso,
    platformReason: 'normal',
    isExtraManual: false,
    updatedAt: serverTimestamp(),
  });

  const remaining = encaixados.slice(1);
  remaining.forEach((item, idx) => {
    item.position = idx + 1;
    batch.update(doc(db, 'queueEntries', item.id), {
      position: idx + 1,
      updatedAt: serverTimestamp(),
    });
  });

  const unitLabel = `Unidade ${first.unitCode} (${first.unitName})`;
  addHistoryToBatch(
    batch,
    'Entrada na plataforma',
    `${unitLabel} entrou na plataforma.`,
    unitLabel,
    now.iso,
    unitId
  );
  addTripLogToBatch(batch, first, now.iso, 'normal', unitId);

  promoteOneFromEsperaInBatch(batch, entries, units, now.iso, modeInfo.mode, unitId);

  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'queueEntries');
  }
}

export async function driverAdiantarVezFirestore(unitId: string): Promise<void> {
  const now = getBrasiliaNow();
  const { units, entries, settings } = await fetchSnapshotState();
  const batch = writeBatch(db);
  const modeInfo = applyReconcileAndMadrugadaToBatch(batch, units, entries, settings, now, unitId);

  const encaixados = sortEncaixados(entries);
  const index = encaixados.findIndex((e) => e.unitId === unitId);
  if (index === -1) {
    throw new QueueRuleError('Apenas unidades encaixadas podem adiantar a vez.');
  }

  const current = encaixados[index];
  const unitLabel = `Unidade ${current.unitCode} (${current.unitName})`;

  if (modeInfo.mode === 'indiana') {
    if (index >= encaixados.length - 1) {
      throw new QueueRuleError('Não há unidade seguinte para trocar de lugar.');
    }
    const next = encaixados[index + 1];
    batch.update(doc(db, 'queueEntries', current.id), {
      position: index + 2,
      updatedAt: serverTimestamp(),
    });
    batch.update(doc(db, 'queueEntries', next.id), {
      position: index + 1,
      updatedAt: serverTimestamp(),
    });
    addHistoryToBatch(
      batch,
      'Adiantou a vez (Indiana)',
      `${unitLabel} trocou de lugar com Unidade ${next.unitCode} (${next.unitName}).`,
      unitLabel,
      now.iso,
      unitId
    );
  } else {
    current.status = 'plataforma';
    current.position = null;
    current.platformAt = now.iso;
    current.platformReason = 'adiantou';
    current.isExtraManual = false;

    batch.update(doc(db, 'queueEntries', current.id), {
      status: 'plataforma',
      position: null,
      platformAt: now.iso,
      platformReason: 'adiantou',
      isExtraManual: false,
      updatedAt: serverTimestamp(),
    });

    const remaining = encaixados.filter((e) => e.id !== current.id);
    remaining.forEach((item, idx) => {
      item.position = idx + 1;
      batch.update(doc(db, 'queueEntries', item.id), {
        position: idx + 1,
        updatedAt: serverTimestamp(),
      });
    });

    addHistoryToBatch(
      batch,
      'Adiantou a vez',
      `${unitLabel} adiantou a vez e foi para a plataforma mantendo o horário do encaixe.`,
      unitLabel,
      now.iso,
      unitId
    );
    addTripLogToBatch(batch, current, now.iso, 'adiantou', unitId);

    promoteOneFromEsperaInBatch(batch, entries, units, now.iso, modeInfo.mode, unitId);
  }

  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'queueEntries');
  }
}

export async function driverDesistirFirestore(unitId: string): Promise<void> {
  const now = getBrasiliaNow();
  const { units, entries, settings } = await fetchSnapshotState();
  const batch = writeBatch(db);
  const modeInfo = applyReconcileAndMadrugadaToBatch(batch, units, entries, settings, now, unitId);

  const active = entries.find(
    (e) => e.unitId === unitId && (e.status === 'encaixado' || e.status === 'espera')
  );
  if (!active) {
    throw new QueueRuleError('Sua unidade não está na fila no momento.');
  }

  if (modeInfo.mode === 'dia_util' && active.status === 'encaixado') {
    throw new QueueRuleError(
      'Quem está entre os encaixados no Dia útil não pode desistir; use "Entrei na plataforma" ou "Adiantou a vez".'
    );
  }

  batch.delete(doc(db, 'queueEntries', active.id));
  if (active.status === 'encaixado') {
    const remaining = sortEncaixados(entries).filter((e) => e.id !== active.id);
    remaining.forEach((item, idx) => {
      batch.update(doc(db, 'queueEntries', item.id), {
        position: idx + 1,
        updatedAt: serverTimestamp(),
      });
    });
  }

  const unitLabel = `Unidade ${active.unitCode} (${active.unitName})`;
  addHistoryToBatch(
    batch,
    'Desistência',
    `${unitLabel} retirou a marcação (${active.status === 'espera' ? 'espera' : 'Fila Indiana'}).`,
    unitLabel,
    now.iso,
    unitId
  );

  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `queueEntries/${active.id}`);
  }
}

export async function adminManualEncaixeFirestore(targetUnitId: string): Promise<void> {
  const now = getBrasiliaNow();
  const { units, entries, settings } = await fetchSnapshotState();
  const batch = writeBatch(db);
  const modeInfo = applyReconcileAndMadrugadaToBatch(batch, units, entries, settings, now);

  if (modeInfo.mode !== 'dia_util') {
    throw new QueueRuleError('Encaixe manual só existe no modo Dia útil.');
  }
  const encaixados = sortEncaixados(entries);
  if (encaixados.length !== 8) {
    throw new QueueRuleError('O encaixe manual só pode ser feito quando as 8 vagas estiverem cheias.');
  }

  const waiting = entries.find((e) => e.unitId === targetUnitId && e.status === 'espera');
  if (!waiting) {
    throw new QueueRuleError('Esta unidade não está aguardando na lista de espera.');
  }

  batch.update(doc(db, 'queueEntries', waiting.id), {
    status: 'encaixado',
    position: 9,
    encaixadoAt: now.iso,
    lastEncaixeAt: now.iso,
    isExtraManual: true,
    updatedAt: serverTimestamp(),
  });
  batch.update(doc(db, 'units', targetUnitId), {
    lastEncaixeAt: now.iso,
    updatedAt: serverTimestamp(),
  });

  const unitLabel = `Unidade ${waiting.unitCode} (${waiting.unitName})`;
  addHistoryToBatch(
    batch,
    'Encaixe manual (9ª vaga)',
    `Administrador encaixou manualmente ${unitLabel} na 9ª vaga extra.`,
    'Administrador',
    now.iso
  );

  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `queueEntries/${waiting.id}`);
  }
}

export async function adminSetModeFirestore(requestedMode: 'dia_util' | 'indiana' | 'auto'): Promise<void> {
  const now = getBrasiliaNow();
  const { units, entries, settings } = await fetchSnapshotState();
  const batch = writeBatch(db);

  if (requestedMode === 'auto') {
    settings.manualMode = '';
    settings.manualModeDate = '';
    batch.update(doc(db, 'appConfig', 'queueSettings'), {
      manualMode: '',
      manualModeDate: '',
      updatedAt: serverTimestamp(),
    });
    const res = applyReconcileAndMadrugadaToBatch(batch, units, entries, settings, now);
    addHistoryToBatch(
      batch,
      'Modo automático restaurado',
      `Modo voltou para automático (${res.autoMode === 'dia_util' ? 'Dia útil' : 'Fila Indiana'}).`,
      'Administrador',
      now.iso
    );
  } else {
    settings.manualMode = requestedMode;
    settings.manualModeDate = now.dateStr;
    batch.update(doc(db, 'appConfig', 'queueSettings'), {
      manualMode: requestedMode,
      manualModeDate: now.dateStr,
      updatedAt: serverTimestamp(),
    });
    applyReconcileAndMadrugadaToBatch(batch, units, entries, settings, now);
    addHistoryToBatch(
      batch,
      'Troca manual de modo',
      `Administrador alterou manualmente para ${
        requestedMode === 'dia_util' ? 'Dia útil (8 vagas)' : 'Fila Indiana'
      } até o fim do dia.`,
      'Administrador',
      now.iso
    );
  }

  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'appConfig/queueSettings');
  }
}

export async function adminClearBoardFirestore(): Promise<void> {
  const now = getBrasiliaNow();
  const entriesSnap = await getDocs(query(collection(db, 'queueEntries'), limit(500)));
  const batch = writeBatch(db);
  for (const d of entriesSnap.docs) {
    batch.delete(d.ref);
  }
  addHistoryToBatch(
    batch,
    'Limpeza do quadro',
    'Administrador limpou todo o quadro (encaixados, espera e plataforma).',
    'Administrador',
    now.iso
  );

  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, 'queueEntries');
  }
}

export async function adminListUnitsFirestore(): Promise<AdminUnitItem[]> {
  try {
    const [unitsSnap, secretsSnap, entriesSnap] = await Promise.all([
      getDocs(query(collection(db, 'units'), limit(500))),
      getDocs(query(collection(db, 'unitSecrets'), limit(500))),
      getDocs(query(collection(db, 'queueEntries'), limit(500))),
    ]);

    const pinMap = new Map<string, string>();
    for (const d of secretsSnap.docs) {
      pinMap.set(d.id, String(d.data().pin ?? ''));
    }

    const statusMap = new Map<string, 'encaixado' | 'espera'>();
    for (const d of entriesSnap.docs) {
      const data = d.data();
      if (data.status === 'encaixado' || data.status === 'espera') {
        statusMap.set(String(data.unitId), data.status);
      }
    }

    const list: AdminUnitItem[] = unitsSnap.docs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        number: Number(data.number),
        code: String(data.code),
        name: String(data.name),
        pin: pinMap.get(d.id) ?? '****',
        lastEncaixeAt:
          typeof data.lastEncaixeAt === 'string' && data.lastEncaixeAt
            ? data.lastEncaixeAt
            : null,
        queueStatus: statusMap.get(d.id) ?? 'disponivel',
      };
    });

    list.sort((a, b) => a.number - b.number);
    return list;
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'unitSecrets');
  }
}

export async function adminCreateUnitFirestore(
  user: FirebaseUser,
  number: number,
  name: string,
  pin: string
): Promise<AdminUnitItem> {
  if (!Number.isInteger(number) || number <= 0 || number > 9999) {
    throw new QueueRuleError('Número da unidade inválido.');
  }
  const cleanName = name.trim();
  if (!cleanName || cleanName.length > 60) {
    throw new QueueRuleError('Informe o nome do motorista/unidade (até 60 caracteres).');
  }
  if (!/^\d{4}$/.test(pin)) {
    throw new QueueRuleError('O PIN da unidade deve ter exatamente 4 dígitos numéricos.');
  }

  const existingSnap = await getDocs(
    query(collection(db, 'units'), where('number', '==', number), limit(1))
  );
  if (!existingSnap.empty) {
    throw new QueueRuleError(`Já existe uma unidade com o número ${formatUnitCode(number)}.`);
  }

  let unitId = String(number);
  const idCheck = await getDoc(doc(db, 'units', unitId));
  if (idCheck.exists()) {
    unitId = String(Date.now()).slice(-4);
    while ((await getDoc(doc(db, 'units', unitId))).exists()) {
      unitId = String(Math.floor(1000 + Math.random() * 8999));
    }
  }

  const code = formatUnitCode(number);
  const pinHash = await sha256Hex(`${number}:${pin}`);
  const nowIso = new Date().toISOString();

  const batch = writeBatch(db);
  batch.set(doc(db, 'units', unitId), {
    number,
    code,
    name: cleanName,
    lastEncaixeAt: null,
    ownerUid: user.uid,
    updatedAt: serverTimestamp(),
  });
  batch.set(doc(db, 'unitSecrets', unitId), {
    unitId,
    number,
    pin,
    pinHash,
    ownerUid: user.uid,
    updatedAt: serverTimestamp(),
  });
  batch.set(doc(db, 'pinChallenges', pinHash), {
    unitId,
    number,
    ownerUid: user.uid,
    createdAt: serverTimestamp(),
  });
  addHistoryToBatch(
    batch,
    'Unidade cadastrada',
    `Unidade ${code} (${cleanName}) cadastrada pelo administrador.`,
    'Administrador',
    nowIso
  );

  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `units/${unitId}`);
  }

  return {
    id: unitId,
    number,
    code,
    name: cleanName,
    pin,
    lastEncaixeAt: null,
    queueStatus: 'disponivel',
  };
}

export async function adminUpdateUnitFirestore(
  user: FirebaseUser,
  unitId: string,
  number: number,
  name: string
): Promise<void> {
  if (!Number.isInteger(number) || number <= 0 || number > 9999) {
    throw new QueueRuleError('Número da unidade inválido.');
  }
  const cleanName = name.trim();
  if (!cleanName || cleanName.length > 60) {
    throw new QueueRuleError('Informe o nome do motorista/unidade (até 60 caracteres).');
  }

  const unitRef = doc(db, 'units', unitId);
  const unitSnap = await getDoc(unitRef);
  if (!unitSnap.exists()) {
    throw new QueueRuleError('Unidade não encontrada.');
  }
  const current = unitSnap.data();

  const conflictSnap = await getDocs(
    query(collection(db, 'units'), where('number', '==', number), limit(2))
  );
  if (conflictSnap.docs.some((d) => d.id !== unitId)) {
    throw new QueueRuleError(`Já existe outra unidade com o número ${formatUnitCode(number)}.`);
  }

  const secretSnap = await getDoc(doc(db, 'unitSecrets', unitId));
  const pin = secretSnap.exists() ? String(secretSnap.data()?.pin ?? '') : '';
  const oldPinHash = secretSnap.exists() ? String(secretSnap.data()?.pinHash ?? '') : '';
  const newCode = formatUnitCode(number);
  const nowIso = new Date().toISOString();

  const batch = writeBatch(db);
  batch.update(unitRef, {
    number,
    code: newCode,
    name: cleanName,
    updatedAt: serverTimestamp(),
  });

  if (pin) {
    const newPinHash = await sha256Hex(`${number}:${pin}`);
    if (oldPinHash && oldPinHash !== newPinHash) {
      batch.delete(doc(db, 'pinChallenges', oldPinHash));
    }
    batch.set(doc(db, 'pinChallenges', newPinHash), {
      unitId,
      number,
      ownerUid: user.uid,
      createdAt: serverTimestamp(),
    });
    batch.update(doc(db, 'unitSecrets', unitId), {
      number,
      pinHash: newPinHash,
      updatedAt: serverTimestamp(),
    });
  }

  // Also sync active queueEntries display fields for this unit
  const qSnap = await getDocs(
    query(collection(db, 'queueEntries'), where('unitId', '==', unitId), limit(50))
  );
  for (const qDoc of qSnap.docs) {
    batch.update(qDoc.ref, {
      unitNumber: number,
      unitCode: newCode,
      unitName: cleanName,
      updatedAt: serverTimestamp(),
    });
  }

  addHistoryToBatch(
    batch,
    'Unidade editada',
    `Unidade ${formatUnitCode(Number(current.number))} (${current.name}) atualizada para ${newCode} (${cleanName}).`,
    'Administrador',
    nowIso
  );

  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `units/${unitId}`);
  }
}

export async function adminUpdateUnitPinFirestore(
  user: FirebaseUser,
  unitId: string,
  pin: string
): Promise<void> {
  if (!/^\d{4}$/.test(pin)) {
    throw new QueueRuleError('O PIN da unidade deve ter exatamente 4 dígitos numéricos.');
  }

  const unitSnap = await getDoc(doc(db, 'units', unitId));
  if (!unitSnap.exists()) {
    throw new QueueRuleError('Unidade não encontrada.');
  }
  const unitData = unitSnap.data();
  const unitNumber = Number(unitData.number);

  const secretSnap = await getDoc(doc(db, 'unitSecrets', unitId));
  const oldPinHash = secretSnap.exists() ? String(secretSnap.data()?.pinHash ?? '') : '';
  const newPinHash = await sha256Hex(`${unitNumber}:${pin}`);
  const nowIso = new Date().toISOString();

  const batch = writeBatch(db);
  if (oldPinHash && oldPinHash !== newPinHash) {
    batch.delete(doc(db, 'pinChallenges', oldPinHash));
  }
  batch.set(doc(db, 'pinChallenges', newPinHash), {
    unitId,
    number: unitNumber,
    ownerUid: user.uid,
    createdAt: serverTimestamp(),
  });
  batch.set(doc(db, 'unitSecrets', unitId), {
    unitId,
    number: unitNumber,
    pin,
    pinHash: newPinHash,
    ownerUid: user.uid,
    updatedAt: serverTimestamp(),
  });
  addHistoryToBatch(
    batch,
    'PIN alterado',
    `PIN da Unidade ${formatUnitCode(unitNumber)} (${unitData.name}) alterado pelo administrador.`,
    'Administrador',
    nowIso
  );

  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `unitSecrets/${unitId}`);
  }
}

export async function adminDeleteUnitFirestore(unitId: string): Promise<void> {
  const now = getBrasiliaNow();
  const { units, entries, settings } = await fetchSnapshotState();
  const unit = units.find((u) => u.id === unitId);
  if (!unit) {
    throw new QueueRuleError('Unidade não encontrada.');
  }

  const secretSnap = await getDoc(doc(db, 'unitSecrets', unitId));
  const pinHash = secretSnap.exists() ? String(secretSnap.data()?.pinHash ?? '') : '';

  const batch = writeBatch(db);
  const modeInfo = applyReconcileAndMadrugadaToBatch(batch, units, entries, settings, now);

  batch.delete(doc(db, 'units', unitId));
  batch.delete(doc(db, 'unitSecrets', unitId));
  if (pinHash) {
    batch.delete(doc(db, 'pinChallenges', pinHash));
  }

  const unitEntries = entries.filter((e) => e.unitId === unitId);
  for (const e of unitEntries) {
    batch.delete(doc(db, 'queueEntries', e.id));
  }

  const remainingEntries = entries.filter((e) => e.unitId !== unitId);
  const remainingEnc = sortEncaixados(remainingEntries);
  remainingEnc.forEach((item, idx) => {
    item.position = idx + 1;
    batch.update(doc(db, 'queueEntries', item.id), {
      position: idx + 1,
      updatedAt: serverTimestamp(),
    });
  });

  promoteOneFromEsperaInBatch(
    batch,
    remainingEntries,
    units.filter((u) => u.id !== unitId),
    now.iso,
    modeInfo.mode
  );

  addHistoryToBatch(
    batch,
    'Unidade removida',
    `Unidade ${unit.code} (${unit.name}) removida do cadastro.`,
    'Administrador',
    now.iso
  );

  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `units/${unitId}`);
  }
}

export async function adminListHistoryFirestore(): Promise<HistoryLogItem[]> {
  try {
    const q = query(
      collection(db, 'historyLogs'),
      orderBy('serverTimestamp', 'desc'),
      limit(120)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        action: String(data.action),
        details: String(data.details),
        actor: String(data.actor),
        createdAt: String(data.createdAt),
      };
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'historyLogs');
  }
}

export async function adminGetStatsFirestore(): Promise<AdminStatsSummary> {
  try {
    const [tripSnap, entriesSnap] = await Promise.all([
      getDocs(query(collection(db, 'tripLogs'), orderBy('serverTimestamp', 'desc'), limit(500))),
      getDocs(query(collection(db, 'queueEntries'), limit(500))),
    ]);

    const tripMap = new Map<string, TripLogRecord>();

    for (const d of tripSnap.docs) {
      const data = d.data();
      const reason =
        data.platformReason === 'adiantou' || data.platformReason === 'abertura_4h'
          ? data.platformReason
          : 'normal';
      tripMap.set(d.id, {
        id: d.id,
        unitId: String(data.unitId),
        unitNumber: Number(data.unitNumber),
        unitCode: String(data.unitCode),
        unitName: String(data.unitName),
        dateStr: String(data.dateStr),
        requestedAt: String(data.requestedAt),
        encaixadoAt:
          typeof data.encaixadoAt === 'string' && data.encaixadoAt ? data.encaixadoAt : null,
        platformAt: String(data.platformAt),
        platformReason: reason,
        waitToEncaixeMinutes: Number(data.waitToEncaixeMinutes ?? 0),
        waitTotalMinutes: Number(data.waitTotalMinutes ?? 0),
      });
    }

    const now = getBrasiliaNow();
    const nowMs = Date.now();
    let activeWaitingCount = 0;
    let activeWaitingSumMin = 0;

    for (const d of entriesSnap.docs) {
      const data = d.data();
      if (data.status === 'espera') {
        activeWaitingCount += 1;
        const reqMs = Date.parse(String(data.requestedAt ?? ''));
        if (Number.isFinite(reqMs)) {
          activeWaitingSumMin += Math.max(0, Math.round((nowMs - reqMs) / 60000));
        }
      } else if (data.status === 'plataforma' && !tripMap.has(d.id)) {
        const requestedAt = String(data.requestedAt ?? '');
        const platformAt =
          typeof data.platformAt === 'string' && data.platformAt ? data.platformAt : requestedAt;
        const encaixeAt =
          typeof data.encaixadoAt === 'string' && data.encaixadoAt ? data.encaixadoAt : null;
        const parsedPlatform = new Date(platformAt);
        const dateStr = Number.isNaN(parsedPlatform.getTime())
          ? now.dateStr
          : getBrasiliaNow(parsedPlatform).dateStr;
        const reason =
          data.platformReason === 'adiantou' || data.platformReason === 'abertura_4h'
            ? data.platformReason
            : 'normal';
        tripMap.set(d.id, {
          id: d.id,
          unitId: String(data.unitId),
          unitNumber: Number(data.unitNumber),
          unitCode: String(data.unitCode),
          unitName: String(data.unitName),
          dateStr,
          requestedAt,
          encaixadoAt: encaixeAt,
          platformAt,
          platformReason: reason,
          waitToEncaixeMinutes: computeWaitMinutes(requestedAt, encaixeAt ?? platformAt),
          waitTotalMinutes: computeWaitMinutes(requestedAt, platformAt),
        });
      }
    }

    const trips = Array.from(tripMap.values()).sort((a, b) =>
      b.platformAt.localeCompare(a.platformAt)
    );

    return {
      trips,
      activeWaitingCount,
      activeWaitingAvgMinutes:
        activeWaitingCount > 0 ? Math.round(activeWaitingSumMin / activeWaitingCount) : 0,
      todayDateStr: now.dateStr,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'tripLogs');
  }
}
