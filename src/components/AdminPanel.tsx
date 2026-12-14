import { useCallback, useEffect, useState, type FormEvent } from 'react';
import type { User as FirebaseUser } from 'firebase/auth';
import { BarChart3, Edit2, History, KeyRound, Plus, Trash2, Users } from 'lucide-react';
import {
  adminClearBoardFirestore,
  adminCreateUnitFirestore,
  adminDeleteUnitFirestore,
  adminGetStatsFirestore,
  adminListHistoryFirestore,
  adminListUnitsFirestore,
  adminSetModeFirestore,
  adminUpdateUnitFirestore,
  adminUpdateUnitPinFirestore,
  changeAdminPasswordWithFirestore,
  QueueRuleError,
} from '../lib/firestoreQueue.ts';
import { formatDateTimeBr } from '../lib/format.ts';
import type { AdminStatsSummary, AdminUnitItem, BoardState, HistoryLogItem } from '../types.ts';
import { AdminStatsPanel } from './AdminStatsPanel.tsx';

interface AdminPanelProps {
  firebaseUser: FirebaseUser;
  board: BoardState;
}

export function AdminPanel({ firebaseUser, board }: AdminPanelProps) {
  const [subTab, setSubTab] = useState<'units' | 'stats' | 'controls' | 'history'>('units');
  const [units, setUnits] = useState<AdminUnitItem[]>([]);
  const [history, setHistory] = useState<HistoryLogItem[]>([]);
  const [stats, setStats] = useState<AdminStatsSummary | null>(null);
  const [statsLoading, setStatsLoading] = useState(false);
  const [statsError, setStatsError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Create unit form
  const [newNumber, setNewNumber] = useState('');
  const [newName, setNewName] = useState('');
  const [newPin, setNewPin] = useState('');

  // Inline edit unit
  const [editingUnitId, setEditingUnitId] = useState<string | null>(null);
  const [editNumber, setEditNumber] = useState('');
  const [editName, setEditName] = useState('');

  // Inline edit PIN
  const [editingPinId, setEditingPinId] = useState<string | null>(null);
  const [editPinValue, setEditPinValue] = useState('');

  // Confirm delete / clear board (inline, never window.confirm)
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [confirmClearBoard, setConfirmClearBoard] = useState(false);

  // Change admin password
  const [currentAdminPass, setCurrentAdminPass] = useState('');
  const [newAdminPass, setNewAdminPass] = useState('');

  const loadUnits = useCallback(async () => {
    try {
      const list = await adminListUnitsFirestore();
      setUnits(list);
    } catch (err) {
      if (err instanceof QueueRuleError) {
        setFeedback({ type: 'err', text: err.message });
      }
    }
  }, []);

  const loadHistory = useCallback(async () => {
    try {
      const items = await adminListHistoryFirestore();
      setHistory(items);
    } catch (err) {
      if (err instanceof QueueRuleError) {
        setFeedback({ type: 'err', text: err.message });
      }
    }
  }, []);

  const loadStats = useCallback(async () => {
    setStatsLoading(true);
    setStatsError(null);
    try {
      const summary = await adminGetStatsFirestore();
      setStats(summary);
    } catch (err) {
      setStatsError(
        err instanceof QueueRuleError
          ? err.message
          : 'Não foi possível carregar as estatísticas no momento.'
      );
    } finally {
      setStatsLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    (async () => {
      setLoading(true);
      await Promise.all([loadUnits(), loadHistory(), loadStats()]);
      if (active) setLoading(false);
    })();
    return () => {
      active = false;
    };
  }, [loadUnits, loadHistory, loadStats]);

  const handleCreateUnit = async (e: FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    const num = Number.parseInt(newNumber.trim(), 10);
    if (!Number.isInteger(num) || num <= 0) {
      setFeedback({ type: 'err', text: 'Informe um número de unidade válido.' });
      return;
    }
    if (!newName.trim()) {
      setFeedback({ type: 'err', text: 'Informe o nome da unidade.' });
      return;
    }
    if (!/^\d{4}$/.test(newPin.trim())) {
      setFeedback({ type: 'err', text: 'O PIN da unidade deve ter exatamente 4 dígitos.' });
      return;
    }

    try {
      await adminCreateUnitFirestore(firebaseUser, num, newName.trim(), newPin.trim());
      setNewNumber('');
      setNewName('');
      setNewPin('');
      setFeedback({ type: 'ok', text: 'Unidade cadastrada com sucesso.' });
      await Promise.all([loadUnits(), loadHistory()]);
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof QueueRuleError ? err.message : 'Erro ao cadastrar unidade.',
      });
    }
  };

  const handleSaveEdit = async (id: string) => {
    setFeedback(null);
    const num = Number.parseInt(editNumber.trim(), 10);
    if (!Number.isInteger(num) || num <= 0 || !editName.trim()) {
      setFeedback({ type: 'err', text: 'Número e nome são obrigatórios.' });
      return;
    }
    try {
      await adminUpdateUnitFirestore(firebaseUser, id, num, editName.trim());
      setEditingUnitId(null);
      setFeedback({ type: 'ok', text: 'Unidade atualizada.' });
      await Promise.all([loadUnits(), loadHistory()]);
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof QueueRuleError ? err.message : 'Erro ao editar unidade.',
      });
    }
  };

  const handleSavePin = async (id: string) => {
    setFeedback(null);
    if (!/^\d{4}$/.test(editPinValue.trim())) {
      setFeedback({ type: 'err', text: 'O PIN deve ter exatamente 4 dígitos numéricos.' });
      return;
    }
    try {
      await adminUpdateUnitPinFirestore(firebaseUser, id, editPinValue.trim());
      setEditingPinId(null);
      setEditPinValue('');
      setFeedback({ type: 'ok', text: 'PIN atualizado.' });
      await Promise.all([loadUnits(), loadHistory()]);
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof QueueRuleError ? err.message : 'Erro ao alterar PIN.',
      });
    }
  };

  const handleDeleteUnit = async (id: string) => {
    setFeedback(null);
    try {
      await adminDeleteUnitFirestore(id);
      setConfirmDeleteId(null);
      setFeedback({ type: 'ok', text: 'Unidade removida.' });
      await Promise.all([loadUnits(), loadHistory()]);
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof QueueRuleError ? err.message : 'Erro ao remover unidade.',
      });
    }
  };

  const handleModeChange = async (mode: 'dia_util' | 'indiana' | 'auto') => {
    setFeedback(null);
    try {
      await adminSetModeFirestore(mode);
      setFeedback({ type: 'ok', text: 'Modo da fila atualizado.' });
      await loadHistory();
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof QueueRuleError ? err.message : 'Erro ao alterar modo.',
      });
    }
  };

  const handleClearBoard = async () => {
    setFeedback(null);
    try {
      await adminClearBoardFirestore();
      setConfirmClearBoard(false);
      setFeedback({ type: 'ok', text: 'Quadro limpo com sucesso.' });
      await Promise.all([loadUnits(), loadHistory()]);
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof QueueRuleError ? err.message : 'Erro ao limpar quadro.',
      });
    }
  };

  const handleChangeAdminPass = async (e: FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    if (newAdminPass.length < 6) {
      setFeedback({ type: 'err', text: 'A nova senha deve ter pelo menos 6 caracteres.' });
      return;
    }
    try {
      await changeAdminPasswordWithFirestore(firebaseUser, newAdminPass, currentAdminPass);
      setCurrentAdminPass('');
      setNewAdminPass('');
      setFeedback({ type: 'ok', text: 'Senha do administrador alterada.' });
      await loadHistory();
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof QueueRuleError ? err.message : 'Erro ao alterar senha.',
      });
    }
  };

  return (
    <main className="mx-auto w-full max-w-7xl px-3 py-4 sm:px-6 sm:py-6 space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-slate-900">Painel do Administrador</h1>
          <p className="text-xs sm:text-sm text-slate-600">
            Gerencie unidades, PINs, modo da fila, limpeza do quadro e histórico.
          </p>
        </div>

        <div className="flex flex-wrap gap-1 rounded-xl bg-slate-200/70 p-1" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={subTab === 'units'}
            onClick={() => setSubTab('units')}
            className={`inline-flex items-center gap-1.5 min-h-[40px] px-3 py-1.5 text-xs sm:text-sm font-semibold rounded-lg transition-colors whitespace-nowrap cursor-pointer ${
              subTab === 'units' ? 'bg-white text-blue-800 shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Users className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>Unidades e PINs ({units.length})</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={subTab === 'stats'}
            onClick={() => {
              setSubTab('stats');
              loadStats();
            }}
            className={`inline-flex items-center gap-1.5 min-h-[40px] px-3 py-1.5 text-xs sm:text-sm font-semibold rounded-lg transition-colors whitespace-nowrap cursor-pointer ${
              subTab === 'stats' ? 'bg-white text-blue-800 shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <BarChart3 className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>Estatísticas</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={subTab === 'controls'}
            onClick={() => setSubTab('controls')}
            className={`inline-flex items-center gap-1.5 min-h-[40px] px-3 py-1.5 text-xs sm:text-sm font-semibold rounded-lg transition-colors whitespace-nowrap cursor-pointer ${
              subTab === 'controls' ? 'bg-white text-blue-800 shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <KeyRound className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>Quadro e Senha</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={subTab === 'history'}
            onClick={() => {
              setSubTab('history');
              loadHistory();
            }}
            className={`inline-flex items-center gap-1.5 min-h-[40px] px-3 py-1.5 text-xs sm:text-sm font-semibold rounded-lg transition-colors whitespace-nowrap cursor-pointer ${
              subTab === 'history' ? 'bg-white text-blue-800 shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <History className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>Histórico</span>
          </button>
        </div>
      </div>

      {feedback && (
        <div
          role="status"
          className={`rounded-xl border px-4 py-2.5 text-sm font-medium ${
            feedback.type === 'ok'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
              : 'border-red-200 bg-red-50 text-red-800'
          }`}
        >
          {feedback.text}
        </div>
      )}

      {subTab === 'stats' && (
        <AdminStatsPanel
          stats={stats}
          loading={statsLoading}
          error={statsError}
          onRefresh={loadStats}
        />
      )}

      {subTab === 'units' && (
        <div className="space-y-5">
          {/* Cadastrar nova unidade */}
          <form
            onSubmit={handleCreateUnit}
            className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5 space-y-3"
          >
            <h2 className="text-base font-bold text-slate-900">Cadastrar nova unidade</h2>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
              <div>
                <label htmlFor="new-unit-num" className="block text-xs font-semibold text-slate-700 mb-1">
                  Número
                </label>
                <input
                  id="new-unit-num"
                  type="text"
                  inputMode="numeric"
                  value={newNumber}
                  onChange={(e) => setNewNumber(e.target.value.replace(/\D/g, ''))}
                  placeholder="Ex: 70"
                  className="w-full min-h-[42px] rounded-xl border border-slate-300 px-3 py-2 text-sm font-mono-tabular"
                  required
                />
              </div>
              <div className="sm:col-span-2">
                <label htmlFor="new-unit-name" className="block text-xs font-semibold text-slate-700 mb-1">
                  Nome do motorista
                </label>
                <input
                  id="new-unit-name"
                  type="text"
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="Ex: Carlos"
                  className="w-full min-h-[42px] rounded-xl border border-slate-300 px-3 py-2 text-sm"
                  required
                />
              </div>
              <div>
                <label htmlFor="new-unit-pin" className="block text-xs font-semibold text-slate-700 mb-1">
                  PIN (4 dígitos)
                </label>
                <div className="flex gap-2">
                  <input
                    id="new-unit-pin"
                    type="text"
                    inputMode="numeric"
                    maxLength={4}
                    value={newPin}
                    onChange={(e) => setNewPin(e.target.value.replace(/\D/g, '').slice(0, 4))}
                    placeholder="1234"
                    className="w-full min-h-[42px] rounded-xl border border-slate-300 px-3 py-2 text-sm font-mono-tabular"
                    required
                  />
                  <button
                    type="submit"
                    className="inline-flex items-center gap-1 min-h-[42px] px-3.5 py-2 text-xs sm:text-sm font-semibold rounded-xl bg-blue-700 text-white hover:bg-blue-800 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Plus className="w-4 h-4" aria-hidden="true" />
                    <span>Cadastrar</span>
                  </button>
                </div>
              </div>
            </div>
          </form>

          {/* Lista completa de unidades e PINs */}
          <div className="rounded-2xl border border-slate-200 bg-white overflow-hidden">
            {loading ? (
              <div className="p-5 text-sm text-slate-500">Carregando unidades...</div>
            ) : (
              <div className="divide-y divide-slate-100">
                {units.map((u) => {
                  const isEditing = editingUnitId === u.id;
                  const isEditingPin = editingPinId === u.id;
                  const isConfirmingDelete = confirmDeleteId === u.id;

                  return (
                    <div
                      key={u.id}
                      className="flex flex-col gap-2.5 p-3.5 sm:px-5 sm:py-3.5 lg:flex-row lg:items-center lg:justify-between"
                    >
                      {isEditing ? (
                        <div className="flex flex-wrap items-center gap-2 flex-1">
                          <input
                            type="text"
                            inputMode="numeric"
                            value={editNumber}
                            onChange={(e) => setEditNumber(e.target.value.replace(/\D/g, ''))}
                            aria-label="Número da unidade"
                            className="w-20 min-h-[38px] rounded-lg border border-slate-300 px-2.5 py-1 text-sm font-mono-tabular"
                          />
                          <input
                            type="text"
                            value={editName}
                            onChange={(e) => setEditName(e.target.value)}
                            aria-label="Nome do motorista"
                            className="flex-1 min-w-[160px] min-h-[38px] rounded-lg border border-slate-300 px-2.5 py-1 text-sm"
                          />
                          <button
                            type="button"
                            onClick={() => handleSaveEdit(u.id)}
                            className="min-h-[38px] px-3 py-1.5 text-xs font-semibold rounded-lg bg-blue-700 text-white hover:bg-blue-800 cursor-pointer"
                          >
                            Salvar
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingUnitId(null)}
                            className="min-h-[38px] px-3 py-1.5 text-xs font-semibold rounded-lg bg-slate-100 text-slate-700 hover:bg-slate-200 cursor-pointer"
                          >
                            Cancelar
                          </button>
                        </div>
                      ) : (
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                            <span className="text-sm sm:text-base font-bold text-slate-900 font-mono-tabular">
                              {u.code}
                            </span>
                            <span className="text-sm sm:text-base font-semibold text-slate-800">
                              {u.name}
                            </span>
                            <span className="text-xs text-slate-500 font-mono-tabular">
                              · PIN: <strong className="text-slate-900">{u.pin}</strong>
                            </span>
                            <span className="text-xs text-slate-500">
                              ·{' '}
                              {u.queueStatus === 'encaixado'
                                ? 'Encaixado'
                                : u.queueStatus === 'espera'
                                  ? 'Na espera'
                                  : 'Fora da fila'}
                            </span>
                          </div>
                          <p className="mt-0.5 text-xs text-slate-500 font-mono-tabular">
                            Último encaixe (8): {formatDateTimeBr(u.lastEncaixeAt)}
                          </p>
                        </div>
                      )}

                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        {isEditingPin ? (
                          <div className="flex items-center gap-1.5">
                            <input
                              type="text"
                              inputMode="numeric"
                              maxLength={4}
                              value={editPinValue}
                              onChange={(e) =>
                                setEditPinValue(e.target.value.replace(/\D/g, '').slice(0, 4))
                              }
                              placeholder="Novo PIN"
                              className="w-24 min-h-[38px] rounded-lg border border-slate-300 px-2.5 py-1 text-xs font-mono-tabular"
                            />
                            <button
                              type="button"
                              onClick={() => handleSavePin(u.id)}
                              className="min-h-[38px] px-2.5 py-1 text-xs font-semibold rounded-lg bg-blue-700 text-white hover:bg-blue-800 cursor-pointer"
                            >
                              Salvar PIN
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setEditingPinId(null);
                                setEditPinValue('');
                              }}
                              className="min-h-[38px] px-2.5 py-1 text-xs font-semibold rounded-lg bg-slate-100 text-slate-700 hover:bg-slate-200 cursor-pointer"
                            >
                              Cancelar
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => {
                              setEditingPinId(u.id);
                              setEditPinValue(u.pin);
                            }}
                            className="inline-flex items-center gap-1 min-h-[38px] px-2.5 py-1.5 text-xs font-semibold rounded-lg border border-slate-300 bg-white text-slate-700 hover:bg-slate-100 cursor-pointer"
                          >
                            <KeyRound className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>Trocar PIN</span>
                          </button>
                        )}

                        {!isEditing && (
                          <button
                            type="button"
                            onClick={() => {
                              setEditingUnitId(u.id);
                              setEditNumber(String(u.number));
                              setEditName(u.name);
                            }}
                            className="inline-flex items-center gap-1 min-h-[38px] px-2.5 py-1.5 text-xs font-semibold rounded-lg border border-slate-300 bg-white text-slate-700 hover:bg-slate-100 cursor-pointer"
                          >
                            <Edit2 className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>Editar</span>
                          </button>
                        )}

                        {isConfirmingDelete ? (
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => handleDeleteUnit(u.id)}
                              className="min-h-[38px] px-2.5 py-1.5 text-xs font-semibold rounded-lg bg-red-700 text-white hover:bg-red-800 cursor-pointer"
                            >
                              Confirmar exclusão
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(null)}
                              className="min-h-[38px] px-2.5 py-1.5 text-xs font-semibold rounded-lg bg-slate-100 text-slate-700 hover:bg-slate-200 cursor-pointer"
                            >
                              Cancelar
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(u.id)}
                            className="inline-flex items-center gap-1 min-h-[38px] px-2.5 py-1.5 text-xs font-semibold rounded-lg border border-red-200 bg-white text-red-700 hover:bg-red-50 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>Remover</span>
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {subTab === 'controls' && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          <div className="rounded-2xl border border-slate-200 bg-white p-5 space-y-4">
            <div>
              <h2 className="text-base font-bold text-slate-900">Modo da fila</h2>
              <p className="mt-1 text-xs sm:text-sm text-slate-600">
                Modo atual: <strong>{board.mode === 'dia_util' ? 'Dia útil (8 vagas)' : 'Fila Indiana'}</strong> (
                {board.isManualMode ? 'Manual até fim do dia' : 'Automático'}).
              </p>
            </div>

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => handleModeChange('dia_util')}
                className={`min-h-[42px] px-4 py-2 text-sm font-semibold rounded-xl border transition-colors cursor-pointer ${
                  board.mode === 'dia_util'
                    ? 'border-blue-700 bg-blue-700 text-white'
                    : 'border-slate-300 bg-white text-slate-800 hover:bg-slate-100'
                }`}
              >
                Dia útil (8 vagas)
              </button>
              <button
                type="button"
                onClick={() => handleModeChange('indiana')}
                className={`min-h-[42px] px-4 py-2 text-sm font-semibold rounded-xl border transition-colors cursor-pointer ${
                  board.mode === 'indiana'
                    ? 'border-blue-700 bg-blue-700 text-white'
                    : 'border-slate-300 bg-white text-slate-800 hover:bg-slate-100'
                }`}
              >
                Fila Indiana
              </button>
              <button
                type="button"
                onClick={() => handleModeChange('auto')}
                className="min-h-[42px] px-4 py-2 text-sm font-semibold rounded-xl border border-slate-300 bg-slate-50 text-slate-800 hover:bg-slate-100 cursor-pointer"
              >
                Seguir Automático ({board.autoMode === 'dia_util' ? 'Dia útil' : 'Indiana'})
              </button>
            </div>

            <div className="border-t border-slate-200 pt-4">
              <h3 className="text-base font-bold text-slate-900">Limpar quadro</h3>
              <p className="mt-1 text-xs sm:text-sm text-slate-600">
                Remove todos os encaixados, a espera e a lista da plataforma. O histórico de último encaixe das unidades é mantido.
              </p>

              {confirmClearBoard ? (
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={handleClearBoard}
                    className="min-h-[42px] px-4 py-2 text-sm font-semibold rounded-xl bg-red-700 text-white hover:bg-red-800 cursor-pointer"
                  >
                    Confirmar limpeza do quadro
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmClearBoard(false)}
                    className="min-h-[42px] px-4 py-2 text-sm font-semibold rounded-xl bg-slate-100 text-slate-700 hover:bg-slate-200 cursor-pointer"
                  >
                    Cancelar
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmClearBoard(true)}
                  className="mt-3 min-h-[42px] px-4 py-2 text-sm font-semibold rounded-xl border border-red-300 bg-white text-red-700 hover:bg-red-50 cursor-pointer"
                >
                  Limpar quadro agora
                </button>
              )}
            </div>
          </div>

          <form
            onSubmit={handleChangeAdminPass}
            className="rounded-2xl border border-slate-200 bg-white p-5 space-y-4"
          >
            <div>
              <h2 className="text-base font-bold text-slate-900">Alterar senha do administrador</h2>
              <p className="mt-1 text-xs sm:text-sm text-slate-600">
                Aceita senha alfanumérica com pelo menos 6 caracteres.
              </p>
            </div>

            <div>
              <label htmlFor="admin-cur-pass" className="block text-xs font-semibold text-slate-700 mb-1">
                Senha atual
              </label>
              <input
                id="admin-cur-pass"
                type="password"
                value={currentAdminPass}
                onChange={(e) => setCurrentAdminPass(e.target.value)}
                className="w-full min-h-[44px] rounded-xl border border-slate-300 px-3 py-2 text-sm"
                required
              />
            </div>

            <div>
              <label htmlFor="admin-new-pass" className="block text-xs font-semibold text-slate-700 mb-1">
                Nova senha
              </label>
              <input
                id="admin-new-pass"
                type="password"
                value={newAdminPass}
                onChange={(e) => setNewAdminPass(e.target.value)}
                className="w-full min-h-[44px] rounded-xl border border-slate-300 px-3 py-2 text-sm"
                required
              />
            </div>

            <button
              type="submit"
              className="min-h-[44px] px-4 py-2 text-sm font-semibold rounded-xl bg-blue-700 text-white hover:bg-blue-800 cursor-pointer"
            >
              Salvar nova senha
            </button>
          </form>
        </div>
      )}

      {subTab === 'history' && (
        <div className="rounded-2xl border border-slate-200 bg-white divide-y divide-slate-100">
          {history.length === 0 ? (
            <div className="p-5 text-sm text-slate-500">Nenhuma movimentação registrada ainda.</div>
          ) : (
            history.map((item) => (
              <div key={item.id} className="flex flex-col gap-1 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                    <span className="text-sm font-bold text-slate-900">{item.action}</span>
                    <span className="text-xs text-slate-500">· {item.actor}</span>
                  </div>
                  <p className="text-xs sm:text-sm text-slate-700">{item.details}</p>
                </div>
                <span className="text-xs text-slate-500 font-mono-tabular whitespace-nowrap shrink-0">
                  {formatDateTimeBr(item.createdAt)}
                </span>
              </div>
            ))
          )}
        </div>
      )}
    </main>
  );
}
