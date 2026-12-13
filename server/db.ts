import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const DATA_DIR = path.resolve(process.cwd(), 'data');
const DB_PATH = path.join(DATA_DIR, 'cootramo.db');

fs.mkdirSync(DATA_DIR, { recursive: true });

export const db = new DatabaseSync(DB_PATH);
db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA foreign_keys = ON;');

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
  { number: 61, name: 'Sergio', pin: '3495' },
  { number: 65, name: 'Chico', pin: '1132' },
  { number: 67, name: 'Vilson', pin: '9326' },
];

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, originalHex] = parts;
  if (!salt || !originalHex) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const original = Buffer.from(originalHex, 'hex');
  if (derived.length !== original.length) return false;
  return crypto.timingSafeEqual(derived, original);
}

export function timingSafeStringEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export function initDatabase(): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS units (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      number INTEGER NOT NULL UNIQUE,
      name TEXT NOT NULL,
      pin TEXT NOT NULL,
      last_encaixe_at TEXT DEFAULT NULL
    );

    CREATE TABLE IF NOT EXISTS queue_entries (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      unit_id INTEGER NOT NULL REFERENCES units(id) ON DELETE CASCADE,
      status TEXT NOT NULL CHECK(status IN ('encaixado', 'espera', 'plataforma')),
      position INTEGER DEFAULT NULL,
      requested_at TEXT NOT NULL,
      encaixado_at TEXT DEFAULT NULL,
      platform_at TEXT DEFAULT NULL,
      platform_reason TEXT DEFAULT NULL,
      is_extra_manual INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT
    );

    CREATE TABLE IF NOT EXISTS admin_auth (
      id INTEGER PRIMARY KEY CHECK(id = 1),
      username TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      must_change_password INTEGER NOT NULL DEFAULT 1,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sessions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      token_hash TEXT NOT NULL UNIQUE,
      role TEXT NOT NULL CHECK(role IN ('driver', 'admin')),
      unit_id INTEGER DEFAULT NULL REFERENCES units(id) ON DELETE CASCADE,
      created_at TEXT NOT NULL,
      expires_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS history_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      action TEXT NOT NULL,
      details TEXT NOT NULL,
      actor TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
  `);

  const unitCountRow = db.prepare('SELECT COUNT(*) AS count FROM units').get() as { count: number };
  if (unitCountRow.count === 0) {
    const insertUnit = db.prepare('INSERT INTO units (number, name, pin, last_encaixe_at) VALUES (?, ?, ?, NULL)');
    db.exec('BEGIN IMMEDIATE');
    try {
      for (const unit of INITIAL_UNITS) {
        insertUnit.run(unit.number, unit.name, unit.pin);
      }
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  }

  const adminRow = db.prepare('SELECT id FROM admin_auth WHERE id = 1').get() as { id: number } | undefined;
  if (!adminRow) {
    const initialPassword = process.env.INITIAL_ADMIN_PASSWORD || 'fila2026';
    const hash = hashPassword(initialPassword);
    db.prepare(
      'INSERT INTO admin_auth (id, username, password_hash, must_change_password, updated_at) VALUES (1, ?, ?, 1, ?)'
    ).run('admin', hash, new Date().toISOString());
  }
}

export interface SessionRecord {
  id: number;
  role: 'driver' | 'admin';
  unit_id: number | null;
  expires_at: string;
}

export function createSession(role: 'driver' | 'admin', unitId: number | null): string {
  const token = crypto.randomBytes(32).toString('hex');
  const tokenHash = hashToken(token);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000).toISOString();

  // Clean expired sessions opportunistically without touching other active sessions
  db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(now.toISOString());

  db.prepare(
    'INSERT INTO sessions (token_hash, role, unit_id, created_at, expires_at) VALUES (?, ?, ?, ?, ?)'
  ).run(tokenHash, role, unitId, now.toISOString(), expiresAt);

  return token;
}

export function getSessionByToken(token: string): SessionRecord | null {
  const tokenHash = hashToken(token);
  const row = db
    .prepare('SELECT id, role, unit_id, expires_at FROM sessions WHERE token_hash = ?')
    .get(tokenHash) as SessionRecord | undefined;

  if (!row) return null;
  if (new Date(row.expires_at).getTime() <= Date.now()) {
    db.prepare('DELETE FROM sessions WHERE id = ?').run(row.id);
    return null;
  }
  return row;
}

export function deleteSessionByToken(token: string): void {
  const tokenHash = hashToken(token);
  db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash);
}
