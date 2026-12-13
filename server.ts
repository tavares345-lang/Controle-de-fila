import 'dotenv/config';
import express, { type NextFunction, type Request, type Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import {
  createSession,
  db,
  deleteSessionByToken,
  getSessionByToken,
  hashPassword,
  initDatabase,
  timingSafeStringEqual,
  verifyPassword,
  type SessionRecord,
} from './server/db.ts';
import {
  addHistoryLog,
  adminClearBoard,
  adminCreateUnit,
  adminDeleteUnit,
  adminListHistory,
  adminListUnits,
  adminManualEncaixe,
  adminSetMode,
  adminUpdateUnit,
  adminUpdateUnitPin,
  driverAdiantarVez,
  driverDesistir,
  driverEnterPlatform,
  driverJoinQueue,
  getBoardState,
  QueueRuleError,
} from './server/queueService.ts';
import { formatUnitCode } from './server/time.ts';
import type { AuthUser } from './src/types.ts';

initDatabase();

const app = express();
app.set('trust proxy', 1);
app.use(express.json());

interface AuthenticatedRequest extends Request {
  session?: SessionRecord;
  authToken?: string;
}

function extractBearerToken(req: Request): string | null {
  const header = req.headers.authorization;
  if (!header || typeof header !== 'string') return null;
  if (!header.startsWith('Bearer ')) return null;
  const token = header.slice(7).trim();
  return token.length > 0 ? token : null;
}

function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  const token = extractBearerToken(req);
  if (!token) {
    res.status(401).json({ error: 'Sessão expirada ou não autenticada.' });
    return;
  }
  const session = getSessionByToken(token);
  if (!session) {
    res.status(401).json({ error: 'Sessão expirada ou inválida.' });
    return;
  }
  req.session = session;
  req.authToken = token;
  next();
}

function requireDriver(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  if (!req.session || req.session.role !== 'driver' || req.session.unit_id === null) {
    res.status(403).json({ error: 'Ação exclusiva para motoristas autenticados na própria unidade.' });
    return;
  }
  next();
}

function getAdminRow(): {
  id: number;
  username: string;
  password_hash: string;
  must_change_password: number;
} {
  return db
    .prepare('SELECT id, username, password_hash, must_change_password FROM admin_auth WHERE id = 1')
    .get() as {
    id: number;
    username: string;
    password_hash: string;
    must_change_password: number;
  };
}

function requireAdminReady(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  if (!req.session || req.session.role !== 'admin') {
    res.status(403).json({ error: 'Acesso restrito ao administrador.' });
    return;
  }
  const admin = getAdminRow();
  if (admin.must_change_password === 1) {
    res.status(403).json({
      error: 'É obrigatório alterar a senha inicial do administrador antes de continuar.',
      code: 'MUST_CHANGE_PASSWORD',
    });
    return;
  }
  next();
}

function buildAuthUser(session: SessionRecord): AuthUser | null {
  if (session.role === 'admin') {
    const admin = getAdminRow();
    return {
      role: 'admin',
      mustChangePassword: admin.must_change_password === 1,
    };
  }
  if (session.unit_id === null) return null;
  const unit = db
    .prepare('SELECT id, number, name FROM units WHERE id = ?')
    .get(session.unit_id) as { id: number; number: number; name: string } | undefined;
  if (!unit) return null;
  return {
    role: 'driver',
    unitId: unit.id,
    unitNumber: unit.number,
    unitCode: formatUnitCode(unit.number),
    unitName: unit.name,
  };
}

app.post('/api/auth/login', (req: Request, res: Response) => {
  const body = req.body as {
    type?: unknown;
    unitNumber?: unknown;
    pin?: unknown;
    username?: unknown;
    password?: unknown;
  };

  const loginType = body.type === 'admin' ? 'admin' : 'driver';

  if (loginType === 'admin') {
    const username = typeof body.username === 'string' ? body.username.trim() : '';
    const password = typeof body.password === 'string' ? body.password : '';
    const admin = getAdminRow();

    if (username.toLowerCase() !== admin.username.toLowerCase() || !password) {
      res.status(401).json({ error: 'Unidade, PIN ou senha inválidos.' });
      return;
    }

    if (!verifyPassword(password, admin.password_hash)) {
      res.status(401).json({ error: 'Unidade, PIN ou senha inválidos.' });
      return;
    }

    const token = createSession('admin', null);
    res.json({
      token,
      user: {
        role: 'admin',
        mustChangePassword: admin.must_change_password === 1,
      } satisfies AuthUser,
    });
    return;
  }

  // Driver login: unit number + exact 4-digit PIN
  const unitInput = typeof body.unitNumber === 'string' ? body.unitNumber.trim() : String(body.unitNumber ?? '').trim();
  const pinInput = typeof body.pin === 'string' ? body.pin.trim() : '';

  if (!/^\d+$/.test(unitInput) || !/^\d{4}$/.test(pinInput)) {
    res.status(401).json({ error: 'Unidade, PIN ou senha inválidos.' });
    return;
  }

  const unitNumber = Number.parseInt(unitInput, 10);
  if (!Number.isInteger(unitNumber) || unitNumber <= 0) {
    res.status(401).json({ error: 'Unidade, PIN ou senha inválidos.' });
    return;
  }

  const unit = db
    .prepare('SELECT id, number, name, pin FROM units WHERE number = ?')
    .get(unitNumber) as { id: number; number: number; name: string; pin: string } | undefined;

  if (!unit || !timingSafeStringEqual(pinInput, unit.pin)) {
    res.status(401).json({ error: 'Unidade, PIN ou senha inválidos.' });
    return;
  }

  const token = createSession('driver', unit.id);
  res.json({
    token,
    user: {
      role: 'driver',
      unitId: unit.id,
      unitNumber: unit.number,
      unitCode: formatUnitCode(unit.number),
      unitName: unit.name,
    } satisfies AuthUser,
  });
});

app.post('/api/auth/register-unit', (req: Request, res: Response) => {
  const body = req.body as { unitNumber?: unknown; name?: unknown; pin?: unknown };
  const unitInput =
    typeof body.unitNumber === 'string'
      ? body.unitNumber.trim()
      : String(body.unitNumber ?? '').trim();
  const nameInput = typeof body.name === 'string' ? body.name.trim() : '';
  const pinInput = typeof body.pin === 'string' ? body.pin.trim() : '';

  if (!/^\d+$/.test(unitInput)) {
    res.status(400).json({ error: 'Informe um número de unidade válido.' });
    return;
  }

  const unitNumber = Number.parseInt(unitInput, 10);
  if (!Number.isInteger(unitNumber) || unitNumber <= 0 || unitNumber > 9999) {
    res.status(400).json({ error: 'Número da unidade deve estar entre 1 e 9999.' });
    return;
  }

  if (!nameInput || nameInput.length > 60) {
    res.status(400).json({ error: 'Informe o nome do motorista ou da unidade (até 60 caracteres).' });
    return;
  }

  if (!/^\d{4}$/.test(pinInput)) {
    res.status(400).json({ error: 'O PIN da unidade deve ter exatamente 4 dígitos numéricos.' });
    return;
  }

  const created = adminCreateUnit(unitNumber, nameInput, pinInput);
  const token = createSession('driver', created.id);
  res.status(201).json({
    token,
    user: {
      role: 'driver',
      unitId: created.id,
      unitNumber: created.number,
      unitCode: created.code,
      unitName: created.name,
    } satisfies AuthUser,
  });
});

app.post('/api/auth/logout', (req: Request, res: Response) => {
  const token = extractBearerToken(req);
  if (token) {
    deleteSessionByToken(token);
  }
  res.json({ ok: true });
});

app.get('/api/auth/me', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  const user = buildAuthUser(req.session!);
  if (!user) {
    res.status(401).json({ error: 'Sessão inválida.' });
    return;
  }
  res.json({ user });
});

app.post('/api/auth/change-admin-password', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  if (req.session!.role !== 'admin') {
    res.status(403).json({ error: 'Apenas o administrador pode alterar esta senha.' });
    return;
  }

  const body = req.body as { currentPassword?: unknown; newPassword?: unknown };
  const newPassword = typeof body.newPassword === 'string' ? body.newPassword : '';
  const currentPassword = typeof body.currentPassword === 'string' ? body.currentPassword : '';

  if (newPassword.length < 6) {
    res.status(400).json({ error: 'A nova senha deve ter pelo menos 6 caracteres.' });
    return;
  }

  const admin = getAdminRow();

  if (admin.must_change_password === 1) {
    if (newPassword === 'fila2026') {
      res.status(400).json({ error: 'Escolha uma senha diferente da senha inicial padrão.' });
      return;
    }
  } else {
    if (!currentPassword || !verifyPassword(currentPassword, admin.password_hash)) {
      res.status(401).json({ error: 'Senha atual incorreta.' });
      return;
    }
  }

  const newHash = hashPassword(newPassword);
  db.prepare('UPDATE admin_auth SET password_hash = ?, must_change_password = 0, updated_at = ? WHERE id = 1').run(
    newHash,
    new Date().toISOString()
  );

  addHistoryLog('Senha do administrador alterada', 'Administrador atualizou a senha de acesso.', 'Administrador');

  res.json({
    ok: true,
    user: {
      role: 'admin',
      mustChangePassword: false,
    } satisfies AuthUser,
  });
});

app.get('/api/board', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  const session = req.session!;
  if (session.role === 'admin') {
    const admin = getAdminRow();
    if (admin.must_change_password === 1) {
      res.status(403).json({
        error: 'É obrigatório alterar a senha inicial do administrador antes de visualizar o quadro.',
        code: 'MUST_CHANGE_PASSWORD',
      });
      return;
    }
  }

  const board = getBoardState(session.role === 'driver' ? session.unit_id : null, session.role === 'admin');
  res.json(board);
});

app.post('/api/queue/join', requireAuth, requireDriver, (req: AuthenticatedRequest, res: Response) => {
  driverJoinQueue(req.session!.unit_id!);
  const board = getBoardState(req.session!.unit_id, false);
  res.json(board);
});

app.post('/api/queue/enter-platform', requireAuth, requireDriver, (req: AuthenticatedRequest, res: Response) => {
  driverEnterPlatform(req.session!.unit_id!);
  const board = getBoardState(req.session!.unit_id, false);
  res.json(board);
});

app.post('/api/queue/adiantar', requireAuth, requireDriver, (req: AuthenticatedRequest, res: Response) => {
  driverAdiantarVez(req.session!.unit_id!);
  const board = getBoardState(req.session!.unit_id, false);
  res.json(board);
});

app.post('/api/queue/desistir', requireAuth, requireDriver, (req: AuthenticatedRequest, res: Response) => {
  driverDesistir(req.session!.unit_id!);
  const board = getBoardState(req.session!.unit_id, false);
  res.json(board);
});

// Admin endpoints
app.post('/api/admin/manual-encaixe', requireAuth, requireAdminReady, (req: AuthenticatedRequest, res: Response) => {
  const unitId = Number((req.body as { unitId?: unknown }).unitId);
  if (!Number.isInteger(unitId) || unitId <= 0) {
    res.status(400).json({ error: 'Unidade inválida.' });
    return;
  }
  adminManualEncaixe(unitId);
  const board = getBoardState(null, true);
  res.json(board);
});

app.post('/api/admin/mode', requireAuth, requireAdminReady, (req: AuthenticatedRequest, res: Response) => {
  const mode = (req.body as { mode?: unknown }).mode;
  if (mode !== 'dia_util' && mode !== 'indiana' && mode !== 'auto') {
    res.status(400).json({ error: 'Modo inválido.' });
    return;
  }
  adminSetMode(mode);
  const board = getBoardState(null, true);
  res.json(board);
});

app.post('/api/admin/clear-board', requireAuth, requireAdminReady, (_req: AuthenticatedRequest, res: Response) => {
  adminClearBoard();
  const board = getBoardState(null, true);
  res.json(board);
});

app.get('/api/admin/units', requireAuth, requireAdminReady, (_req: AuthenticatedRequest, res: Response) => {
  res.json({ units: adminListUnits() });
});

app.post('/api/admin/units', requireAuth, requireAdminReady, (req: AuthenticatedRequest, res: Response) => {
  const body = req.body as { number?: unknown; name?: unknown; pin?: unknown };
  const number = Number(body.number);
  const name = typeof body.name === 'string' ? body.name : '';
  const pin = typeof body.pin === 'string' ? body.pin.trim() : '';
  const unit = adminCreateUnit(number, name, pin);
  res.status(201).json({ unit });
});

app.put('/api/admin/units/:id', requireAuth, requireAdminReady, (req: AuthenticatedRequest, res: Response) => {
  const id = Number(req.params.id);
  const body = req.body as { number?: unknown; name?: unknown };
  const number = Number(body.number);
  const name = typeof body.name === 'string' ? body.name : '';
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'ID de unidade inválido.' });
    return;
  }
  adminUpdateUnit(id, number, name);
  res.json({ ok: true });
});

app.put('/api/admin/units/:id/pin', requireAuth, requireAdminReady, (req: AuthenticatedRequest, res: Response) => {
  const id = Number(req.params.id);
  const pin = typeof (req.body as { pin?: unknown }).pin === 'string' ? (req.body as { pin: string }).pin.trim() : '';
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'ID de unidade inválido.' });
    return;
  }
  adminUpdateUnitPin(id, pin);
  res.json({ ok: true });
});

app.delete('/api/admin/units/:id', requireAuth, requireAdminReady, (req: AuthenticatedRequest, res: Response) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'ID de unidade inválido.' });
    return;
  }
  adminDeleteUnit(id);
  res.json({ ok: true });
});

app.get('/api/admin/history', requireAuth, requireAdminReady, (_req: AuthenticatedRequest, res: Response) => {
  res.json({ history: adminListHistory() });
});

app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
  if (err instanceof QueueRuleError) {
    res.status(err.status).json({ error: err.message });
    return;
  }
  console.error('Erro inesperado no servidor:', err);
  res.status(500).json({ error: 'Erro interno no servidor.' });
});

async function startServer() {
  const port = Number(process.env.PORT) || 3000;

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build não encontrado.');
      }
    });
  }

  app.listen(port, '0.0.0.0', () => {
    console.log(`Controle de Fila — COOTRAMO ativo na porta ${port}`);
  });
}

startServer();
