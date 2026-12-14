import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import type { User as FirebaseUser } from 'firebase/auth';
import {
  ArrowRightLeft,
  Bell,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Hand,
  LogIn,
  Plus,
  Search,
  UserPlus,
  Volume2,
  VolumeX,
  X,
  XCircle,
} from 'lucide-react';
import {
  adminCreateUnitFirestore,
  adminManualEncaixeFirestore,
  adminSetModeFirestore,
  driverAdiantarVezFirestore,
  driverDesistirFirestore,
  driverEnterPlatformFirestore,
  driverJoinQueueFirestore,
  QueueRuleError,
} from '../lib/firestoreQueue.ts';
import { buildWhatsAppText, formatDateTimeBr, formatTimeBr } from '../lib/format.ts';
import {
  isSoundEnabled,
  playQueueChangeSound,
  playTurnAlertSound,
  setSoundEnabledPref,
  unlockAudio,
} from '../lib/sound.ts';
import type { AuthUser, BoardState } from '../types.ts';
import { SectionHeader } from './SectionHeader.tsx';

interface QueueBoardProps {
  firebaseUser: FirebaseUser;
  user: AuthUser;
  board: BoardState;
}

interface VisualAlert {
  id: number;
  variant: 'turn' | 'change';
  title: string;
  message: string;
}

export function QueueBoard({ firebaseUser, user, board }: QueueBoardProps) {
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [cadastroSearch, setCadastroSearch] = useState('');

  // Sound & discrete visual alert state
  const [soundEnabled, setSoundEnabled] = useState<boolean>(() => isSoundEnabled());
  const [visualAlert, setVisualAlert] = useState<VisualAlert | null>(null);
  const prevBoardRef = useRef<BoardState | null>(null);
  const alertTimerRef = useRef<number | null>(null);

  // Quick inline unit registration on board (for admin)
  const [showAddUnit, setShowAddUnit] = useState(false);
  const [newUnitNum, setNewUnitNum] = useState('');
  const [newUnitName, setNewUnitName] = useState('');
  const [newUnitPin, setNewUnitPin] = useState('');
  const [addUnitFeedback, setAddUnitFeedback] = useState<string | null>(null);

  const showAlert = (variant: 'turn' | 'change', title: string, message: string) => {
    if (alertTimerRef.current !== null) {
      window.clearTimeout(alertTimerRef.current);
    }
    const id = Date.now();
    setVisualAlert({ id, variant, title, message });
    alertTimerRef.current = window.setTimeout(() => {
      setVisualAlert((cur) => (cur?.id === id ? null : cur));
    }, variant === 'turn' ? 7000 : 4500);
  };

  useEffect(() => {
    return () => {
      if (alertTimerRef.current !== null) {
        window.clearTimeout(alertTimerRef.current);
      }
    };
  }, []);

  // Detect status changes and "your turn" events across real-time updates
  useEffect(() => {
    const prev = prevBoardRef.current;
    prevBoardRef.current = board;
    if (!prev) return;

    const prevMe = prev.myUnitStatus;
    const nextMe = board.myUnitStatus;

    // 1. Highest priority: driver reached 1º slot (it's their turn to enter platform!)
    if (
      nextMe &&
      nextMe.status === 'encaixado' &&
      nextMe.position === 1 &&
      (prevMe?.status !== 'encaixado' || prevMe?.position !== 1)
    ) {
      playTurnAlertSound();
      showAlert(
        'turn',
        'É a sua vez!',
        `Unidade ${nextMe.unitCode} chegou ao 1º lugar para entrar na plataforma.`
      );
      return;
    }

    // 2. Driver promoted from espera/livre to encaixado
    if (
      nextMe &&
      nextMe.status === 'encaixado' &&
      prevMe &&
      prevMe.status !== 'encaixado'
    ) {
      playTurnAlertSound();
      showAlert(
        'turn',
        'Unidade encaixada',
        `Unidade ${nextMe.unitCode} entrou na ${nextMe.position}ª vaga.`
      );
      return;
    }

    // 3. Driver moved up in position (either encaixados or espera)
    if (
      nextMe &&
      prevMe &&
      nextMe.status === prevMe.status &&
      nextMe.position !== null &&
      prevMe.position !== null &&
      nextMe.position < prevMe.position
    ) {
      playQueueChangeSound();
      showAlert(
        'change',
        'Fila avançou',
        `Unidade ${nextMe.unitCode} subiu para a ${nextMe.position}ª posição${
          nextMe.status === 'espera' ? ' da espera' : ''
        }.`
      );
      return;
    }

    // 4. General queue state changes visible on board
    const modeChanged = prev.mode !== board.mode;
    const encSigPrev = prev.encaixados.map((e) => `${e.unitId}:${e.position}`).join(',');
    const encSigNext = board.encaixados.map((e) => `${e.unitId}:${e.position}`).join(',');
    const espSigPrev = prev.espera.map((e) => `${e.unitId}:${e.position}`).join(',');
    const espSigNext = board.espera.map((e) => `${e.unitId}:${e.position}`).join(',');
    const platChanged = prev.plataforma.length !== board.plataforma.length;

    if (modeChanged) {
      playQueueChangeSound();
      showAlert(
        'change',
        'Modo alterado',
        `Quadro mudou para ${board.mode === 'dia_util' ? 'Dia útil (8 vagas)' : 'Fila Indiana'}.`
      );
      return;
    }

    if (platChanged && board.plataforma.length > prev.plataforma.length) {
      const latest = board.plataforma[0];
      playQueueChangeSound();
      showAlert(
        'change',
        'Entrada na plataforma',
        latest
          ? `Unid. ${latest.unitCode} (${latest.unitName}) foi para a plataforma.`
          : 'Uma unidade entrou na plataforma.'
      );
      return;
    }

    if (encSigPrev !== encSigNext || espSigPrev !== espSigNext || platChanged) {
      playQueueChangeSound();
      showAlert(
        'change',
        'Fila atualizada',
        `${board.encaixados.length} encaixado(s)${
          board.mode === 'dia_util' ? ` · ${board.espera.length} na espera` : ''
        }.`
      );
    }
  }, [board]);

  const handleToggleSound = () => {
    const next = !soundEnabled;
    setSoundEnabled(next);
    setSoundEnabledPref(next);
    if (next) {
      unlockAudio();
      playQueueChangeSound();
    }
  };

  const runAction = async (key: string, fn: () => Promise<void>) => {
    unlockAudio();
    setBusyAction(key);
    setActionError(null);
    try {
      await fn();
    } catch (err) {
      if (err instanceof QueueRuleError) {
        setActionError(err.message);
      } else {
        setActionError('Não foi possível concluir a ação. Tente novamente.');
      }
    } finally {
      setBusyAction(null);
    }
  };

  const handleCopyWhatsApp = async () => {
    const text = buildWhatsAppText(board);
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const textarea = document.createElement('textarea');
      textarea.value = text;
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';
      document.body.appendChild(textarea);
      textarea.focus();
      textarea.select();
      document.execCommand('copy');
      document.body.removeChild(textarea);
    }
    setCopied(true);
    window.setTimeout(() => setCopied(false), 2500);
  };

  const handleBoardAddUnit = async (e: FormEvent) => {
    e.preventDefault();
    setAddUnitFeedback(null);
    const num = Number.parseInt(newUnitNum.trim(), 10);
    if (!Number.isInteger(num) || num <= 0) {
      setAddUnitFeedback('Informe um número de unidade válido.');
      return;
    }
    if (!newUnitName.trim()) {
      setAddUnitFeedback('Informe o nome do motorista.');
      return;
    }
    if (!/^\d{4}$/.test(newUnitPin.trim())) {
      setAddUnitFeedback('O PIN deve ter exatamente 4 dígitos numéricos.');
      return;
    }

    setBusyAction('add-unit');
    try {
      await adminCreateUnitFirestore(firebaseUser, num, newUnitName.trim(), newUnitPin.trim());
      setNewUnitNum('');
      setNewUnitName('');
      setNewUnitPin('');
      setShowAddUnit(false);
      showAlert('change', 'Unidade cadastrada', `Unidade ${String(num).padStart(2, '0')} adicionada ao cadastro.`);
    } catch (err) {
      setAddUnitFeedback(err instanceof QueueRuleError ? err.message : 'Erro ao cadastrar unidade.');
    } finally {
      setBusyAction(null);
    }
  };

  const filteredCadastro = useMemo(() => {
    const q = cadastroSearch.trim().toLowerCase();
    if (!q) return board.cadastro;
    return board.cadastro.filter(
      (u) =>
        u.code.toLowerCase().includes(q) ||
        String(u.number).includes(q) ||
        u.name.toLowerCase().includes(q)
    );
  }, [board.cadastro, cadastroSearch]);

  const [year, month, day] = board.brasiliaDate.split('-');
  const dateDisplay = day && month && year ? `${day}/${month}/${year}` : board.brasiliaDate;
  const totalSlotsDiaUtil = board.encaixados.length === 9 ? 9 : 8;
  const isMyTurnFirst =
    user.role === 'driver' &&
    board.myUnitStatus?.status === 'encaixado' &&
    board.myUnitStatus?.position === 1;
  const myUnitId = user.unitId ?? '';

  return (
    <main className="mx-auto w-full max-w-7xl px-3 py-4 sm:px-6 sm:py-6 space-y-5 sm:space-y-7">
      {/* Discrete Visual Alert Toast */}
      {visualAlert && (
        <div
          role="status"
          aria-live="polite"
          className={`flex items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5 text-xs sm:text-sm transition-opacity duration-200 ${
            visualAlert.variant === 'turn'
              ? 'border-emerald-300 bg-emerald-50 text-emerald-950 shadow-sm'
              : 'border-blue-200 bg-blue-50 text-slate-900'
          }`}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <Bell
              className={`w-4 h-4 shrink-0 ${
                visualAlert.variant === 'turn' ? 'text-emerald-700' : 'text-blue-700'
              }`}
              aria-hidden="true"
            />
            <p className="min-w-0 truncate sm:whitespace-normal">
              <strong className="font-bold">{visualAlert.title}</strong>{' '}
              <span className="text-slate-700">{visualAlert.message}</span>
            </p>
          </div>
          <button
            type="button"
            onClick={() => setVisualAlert(null)}
            aria-label="Fechar alerta"
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 hover:bg-black/5 hover:text-slate-900 shrink-0 cursor-pointer"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>
      )}

      {/* Top Mode & Controls Strip */}
      <section className="rounded-2xl border border-slate-200 bg-white p-3.5 sm:p-5">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
              <span className="text-base sm:text-lg font-bold text-slate-900">
                {board.mode === 'dia_util' ? 'Dia útil (8 vagas)' : 'Fila Indiana'}
              </span>
              <span className="text-slate-300" aria-hidden="true">·</span>
              <span
                className={`text-xs sm:text-sm font-semibold ${
                  board.isManualMode ? 'text-amber-700' : 'text-blue-700'
                }`}
              >
                {board.isManualMode ? 'Modo Manual (até fim do dia)' : 'Modo Automático'}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs sm:text-sm text-slate-600 font-mono-tabular">
              <span>{board.brasiliaWeekdayLabel}</span>
              <span aria-hidden="true">·</span>
              <span>{dateDisplay}</span>
              <span aria-hidden="true">·</span>
              <span>{board.brasiliaTime} (Brasília)</span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {user.role === 'admin' && (
              <div
                className="flex items-center gap-1 rounded-xl bg-slate-100 p-1"
                role="group"
                aria-label="Trocar modo da fila"
              >
                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={() => runAction('mode-dia_util', () => adminSetModeFirestore('dia_util'))}
                  className={`min-h-[38px] px-2.5 py-1.5 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap cursor-pointer ${
                    board.mode === 'dia_util'
                      ? 'bg-white text-blue-800 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Dia útil
                </button>
                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={() => runAction('mode-indiana', () => adminSetModeFirestore('indiana'))}
                  className={`min-h-[38px] px-2.5 py-1.5 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap cursor-pointer ${
                    board.mode === 'indiana'
                      ? 'bg-white text-blue-800 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Fila Indiana
                </button>
                {board.isManualMode && (
                  <button
                    type="button"
                    disabled={busyAction !== null}
                    onClick={() => runAction('mode-auto', () => adminSetModeFirestore('auto'))}
                    className="min-h-[38px] px-2.5 py-1.5 text-xs font-semibold rounded-lg text-amber-800 hover:bg-amber-100/70 transition-colors whitespace-nowrap cursor-pointer"
                  >
                    Voltar p/ Automático
                  </button>
                )}
              </div>
            )}

            <button
              type="button"
              onClick={handleToggleSound}
              aria-pressed={soundEnabled}
              title={soundEnabled ? 'Silenciar alertas sonoros' : 'Ativar alertas sonoros'}
              className="inline-flex items-center justify-center gap-1.5 min-h-[42px] px-3 py-2 text-xs sm:text-sm font-semibold rounded-xl border border-slate-300 bg-white text-slate-700 hover:bg-slate-100 transition-colors whitespace-nowrap cursor-pointer"
            >
              {soundEnabled ? (
                <>
                  <Volume2 className="w-4 h-4 text-blue-700 shrink-0" aria-hidden="true" />
                  <span>Som ativo</span>
                </>
              ) : (
                <>
                  <VolumeX className="w-4 h-4 text-slate-400 shrink-0" aria-hidden="true" />
                  <span>Som mudo</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={handleCopyWhatsApp}
              className="inline-flex items-center justify-center gap-1.5 min-h-[42px] px-3.5 py-2 text-xs sm:text-sm font-semibold rounded-xl bg-emerald-700 text-white hover:bg-emerald-800 transition-colors whitespace-nowrap cursor-pointer"
            >
              {copied ? (
                <>
                  <Check className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>Copiado!</span>
                </>
              ) : (
                <>
                  <Copy className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>Copiar para o WhatsApp</span>
                </>
              )}
            </button>
          </div>
        </div>

        {board.isMadrugadaBlocked && (
          <div className="mt-3 flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2.5 text-xs sm:text-sm text-amber-900">
            <Clock className="w-4 h-4 mt-0.5 shrink-0 text-amber-700" aria-hidden="true" />
            <span>
              <strong>Madrugada (00h às 04h):</strong> ninguém encaixa neste intervalo. Você pode marcar disponibilidade para ficar aguardando a abertura das 04h.
            </span>
          </div>
        )}

        {actionError && (
          <div
            role="alert"
            className="mt-3 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs sm:text-sm font-medium text-red-800"
          >
            {actionError}
          </div>
        )}
      </section>

      {/* Logged-in Driver Quick Action Strip */}
      {user.role === 'driver' && board.myUnitStatus && (
        <section
          className={`rounded-2xl border p-3.5 sm:p-4 transition-colors duration-200 ${
            isMyTurnFirst
              ? 'border-emerald-400 bg-emerald-50/70'
              : 'border-blue-200 bg-blue-50/70'
          }`}
        >
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                <span className="text-sm sm:text-base font-bold text-slate-900 font-mono-tabular">
                  Sua Unidade: {board.myUnitStatus.unitCode}
                </span>
                <span className="text-sm sm:text-base font-semibold text-slate-800 truncate">
                  · {board.myUnitStatus.unitName}
                </span>
                {isMyTurnFirst && (
                  <span className="text-xs sm:text-sm font-bold text-emerald-800">
                    · Sua vez na plataforma
                  </span>
                )}
              </div>
              <p className="mt-0.5 text-xs sm:text-sm text-slate-700">
                {board.myUnitStatus.status === 'encaixado' &&
                  `Encaixado na posição ${board.myUnitStatus.position}º${
                    board.myUnitStatus.encaixadoAt
                      ? ` (${formatDateTimeBr(board.myUnitStatus.encaixadoAt)})`
                      : ''
                  }`}
                {board.myUnitStatus.status === 'espera' &&
                  `Aguardando na lista de espera (${board.myUnitStatus.position}º da fila)`}
                {board.myUnitStatus.status === 'livre' &&
                  `Fora da fila · Último encaixe: ${formatDateTimeBr(board.myUnitStatus.lastEncaixeAt)}`}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {board.myUnitStatus.canMarcarDisponivel && (
                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={() => runAction('join', () => driverJoinQueueFirestore(myUnitId))}
                  className="inline-flex items-center justify-center gap-1.5 min-h-[44px] px-4 py-2 text-sm font-semibold rounded-xl bg-blue-700 text-white hover:bg-blue-800 disabled:opacity-60 transition-colors whitespace-nowrap cursor-pointer"
                >
                  <Hand className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>{busyAction === 'join' ? 'Marcando...' : 'Disponível'}</span>
                </button>
              )}

              {board.myUnitStatus.canEnterPlatform && (
                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={() => runAction('enter-platform', () => driverEnterPlatformFirestore(myUnitId))}
                  className="inline-flex items-center justify-center gap-1.5 min-h-[44px] px-4 py-2 text-sm font-semibold rounded-xl bg-emerald-700 text-white hover:bg-emerald-800 disabled:opacity-60 transition-colors whitespace-nowrap cursor-pointer"
                >
                  <LogIn className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>{busyAction === 'enter-platform' ? 'Confirmando...' : 'Entrei na plataforma'}</span>
                </button>
              )}

              {board.myUnitStatus.canAdiantar && (
                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={() => runAction('adiantar', () => driverAdiantarVezFirestore(myUnitId))}
                  className="inline-flex items-center justify-center gap-1.5 min-h-[44px] px-3.5 py-2 text-sm font-semibold rounded-xl border border-slate-300 bg-white text-slate-800 hover:bg-slate-100 disabled:opacity-60 transition-colors whitespace-nowrap cursor-pointer"
                >
                  <ArrowRightLeft className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>{busyAction === 'adiantar' ? 'Processando...' : 'Adiantou a vez'}</span>
                </button>
              )}

              {board.myUnitStatus.canDesistir && (
                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={() => runAction('desistir', () => driverDesistirFirestore(myUnitId))}
                  className="inline-flex items-center justify-center gap-1.5 min-h-[44px] px-3.5 py-2 text-sm font-semibold rounded-xl border border-red-300 bg-white text-red-700 hover:bg-red-50 disabled:opacity-60 transition-colors whitespace-nowrap cursor-pointer"
                >
                  <XCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>{busyAction === 'desistir' ? 'Saindo...' : 'Desistir'}</span>
                </button>
              )}
            </div>
          </div>
        </section>
      )}

      {/* Section 1: Encaixados */}
      <section>
        <SectionHeader
          title={board.mode === 'dia_util' ? 'Quadros de Encaixe' : 'Fila Indiana (Ordem de Chegada)'}
          countText={
            board.mode === 'dia_util'
              ? `${board.encaixados.length}/${totalSlotsDiaUtil} vagas`
              : `${board.encaixados.length} na fila`
          }
          explanation={
            board.mode === 'dia_util'
              ? 'São 8 vagas fixas. Apenas o 1º encaixado clica em "Entrei na plataforma" e o 1º da espera sobe automaticamente. Quem adianta a vez vai para a plataforma mantendo o horário do encaixe.'
              : 'Na Fila Indiana todos que marcam disponibilidade encaixam por ordem de chegada, sem limite de 8 vagas. "Adiantou a vez" troca de lugar com a unidade seguinte e qualquer unidade pode desistir.'
          }
        />

        {board.mode === 'dia_util' ? (
          <div className="grid grid-cols-2 gap-2 sm:gap-3 lg:grid-cols-4">
            {Array.from({ length: totalSlotsDiaUtil }, (_, idx) => {
              const slotNum = idx + 1;
              const item = board.encaixados[idx];
              if (!item) {
                return (
                  <div
                    key={`slot-empty-${slotNum}`}
                    className="flex flex-col justify-between rounded-xl border border-dashed border-slate-300 bg-slate-100/60 p-2.5 sm:p-3.5 min-h-[84px] sm:min-h-[104px]"
                  >
                    <div className="flex items-center justify-between text-xs font-semibold text-slate-400 font-mono-tabular">
                      <span>{slotNum}º</span>
                      <span>Vaga livre</span>
                    </div>
                    <p className="text-xs text-slate-400">Aguardando unidade</p>
                  </div>
                );
              }

              const isOwn = user.role === 'driver' && user.unitId === item.unitId;
              const isOwnFirst = isOwn && slotNum === 1;
              return (
                <div
                  key={item.entryId}
                  className={`flex flex-col justify-between rounded-xl border p-2.5 sm:p-3.5 min-h-[84px] sm:min-h-[104px] transition-colors ${
                    isOwnFirst
                      ? 'border-emerald-500 bg-emerald-50/70'
                      : isOwn
                        ? 'border-blue-400 bg-blue-50/50'
                        : item.isExtraManual
                          ? 'border-amber-300 bg-amber-50/40'
                          : 'border-slate-200 bg-white'
                  }`}
                >
                  <div>
                    <div className="flex items-center justify-between gap-1 text-[11px] sm:text-xs font-semibold">
                      <span className={`font-mono-tabular ${isOwnFirst ? 'text-emerald-800' : 'text-blue-800'}`}>
                        {slotNum}º{item.isExtraManual ? ' · Extra' : isOwnFirst ? ' · Sua vez' : ''}
                      </span>
                      <span className="font-mono-tabular text-slate-500 truncate">
                        {formatDateTimeBr(item.encaixadoAt)}
                      </span>
                    </div>
                    <div className="mt-1 flex items-baseline gap-1.5 min-w-0">
                      <span className="text-sm sm:text-base font-bold text-slate-900 font-mono-tabular shrink-0">
                        {item.unitCode}
                      </span>
                      <span className="text-xs sm:text-sm font-semibold text-slate-800 truncate">
                        {item.unitName}
                      </span>
                    </div>
                  </div>

                  {isOwn && (
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {slotNum === 1 && (
                        <button
                          type="button"
                          disabled={busyAction !== null}
                          onClick={() => runAction('enter-platform', () => driverEnterPlatformFirestore(myUnitId))}
                          className="flex-1 min-h-[36px] px-2 py-1 text-[11px] sm:text-xs font-semibold rounded-lg bg-emerald-700 text-white hover:bg-emerald-800 whitespace-nowrap cursor-pointer"
                        >
                          Entrei na plataforma
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={busyAction !== null}
                        onClick={() => runAction('adiantar', () => driverAdiantarVezFirestore(myUnitId))}
                        className="flex-1 min-h-[36px] px-2 py-1 text-[11px] sm:text-xs font-semibold rounded-lg border border-slate-300 bg-white text-slate-800 hover:bg-slate-100 whitespace-nowrap cursor-pointer"
                      >
                        Adiantou a vez
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        ) : board.encaixados.length === 0 ? (
          <div className="rounded-xl border border-slate-200 bg-white p-4 text-sm text-slate-500">
            Nenhuma unidade na Fila Indiana no momento.
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-2 sm:gap-3 lg:grid-cols-4">
            {board.encaixados.map((item, idx) => {
              const isOwn = user.role === 'driver' && user.unitId === item.unitId;
              const isOwnFirst = isOwn && idx === 0;
              const canAdiantarIndiana = idx < board.encaixados.length - 1;
              return (
                <div
                  key={item.entryId}
                  className={`flex flex-col justify-between rounded-xl border p-2.5 sm:p-3.5 min-h-[84px] transition-colors ${
                    isOwnFirst
                      ? 'border-emerald-500 bg-emerald-50/70'
                      : isOwn
                        ? 'border-blue-400 bg-blue-50/50'
                        : 'border-slate-200 bg-white'
                  }`}
                >
                  <div>
                    <div className="flex items-center justify-between gap-1 text-[11px] sm:text-xs font-semibold">
                      <span className={`font-mono-tabular ${isOwnFirst ? 'text-emerald-800' : 'text-blue-800'}`}>
                        {item.position}º{isOwnFirst ? ' · Sua vez' : ''}
                      </span>
                      <span className="font-mono-tabular text-slate-500 truncate">
                        {formatDateTimeBr(item.encaixadoAt)}
                      </span>
                    </div>
                    <div className="mt-1 flex items-baseline gap-1.5 min-w-0">
                      <span className="text-sm sm:text-base font-bold text-slate-900 font-mono-tabular shrink-0">
                        {item.unitCode}
                      </span>
                      <span className="text-xs sm:text-sm font-semibold text-slate-800 truncate">
                        {item.unitName}
                      </span>
                    </div>
                  </div>

                  {isOwn && (
                    <div className="mt-2 flex flex-wrap gap-1">
                      {idx === 0 && (
                        <button
                          type="button"
                          disabled={busyAction !== null}
                          onClick={() => runAction('enter-platform', () => driverEnterPlatformFirestore(myUnitId))}
                          className="w-full min-h-[36px] px-2 py-1 text-[11px] sm:text-xs font-semibold rounded-lg bg-emerald-700 text-white hover:bg-emerald-800 whitespace-nowrap cursor-pointer"
                        >
                          Entrei na plataforma
                        </button>
                      )}
                      {canAdiantarIndiana && (
                        <button
                          type="button"
                          disabled={busyAction !== null}
                          onClick={() => runAction('adiantar', () => driverAdiantarVezFirestore(myUnitId))}
                          className="flex-1 min-h-[36px] px-2 py-1 text-[11px] sm:text-xs font-semibold rounded-lg border border-slate-300 bg-white text-slate-800 hover:bg-slate-100 whitespace-nowrap cursor-pointer"
                        >
                          Adiantou
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={busyAction !== null}
                        onClick={() => runAction('desistir', () => driverDesistirFirestore(myUnitId))}
                        className="flex-1 min-h-[36px] px-2 py-1 text-[11px] sm:text-xs font-semibold rounded-lg border border-red-300 bg-white text-red-700 hover:bg-red-50 whitespace-nowrap cursor-pointer"
                      >
                        Desistir
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Section 2: Lista de espera (Dia útil only) & Section 3: Entraram na plataforma */}
      <div className={`grid grid-cols-1 gap-5 sm:gap-6 ${board.mode === 'dia_util' ? 'lg:grid-cols-2' : ''}`}>
        {board.mode === 'dia_util' && (
          <section>
            <SectionHeader
              title="Lista de espera"
              countText={`${board.espera.length} aguardando`}
              explanation="Ordenada pelo último encaixe: quem nunca encaixou tem prioridade, seguido por quem está há mais tempo sem encaixar. Quem está na espera pode desistir."
            />

            <div className="rounded-2xl border border-slate-200 bg-white divide-y divide-slate-100">
              {board.espera.length === 0 ? (
                <div className="p-4 text-sm text-slate-500">Nenhuma unidade na espera.</div>
              ) : (
                board.espera.map((item) => {
                  const isOwn = user.role === 'driver' && user.unitId === item.unitId;
                  return (
                    <div
                      key={item.entryId}
                      className={`flex items-center justify-between gap-2 px-3 py-2.5 sm:px-4 sm:py-3 ${
                        isOwn ? 'bg-blue-50/40' : ''
                      }`}
                    >
                      <div className="flex items-baseline gap-2 min-w-0">
                        <span className="text-xs font-bold text-amber-700 font-mono-tabular shrink-0">
                          {item.position}º
                        </span>
                        <span className="text-sm font-bold text-slate-900 font-mono-tabular shrink-0">
                          {item.unitCode}
                        </span>
                        <span className="text-sm font-medium text-slate-800 truncate">
                          {item.unitName}
                        </span>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <div className="text-right">
                          <span className="block text-[10px] font-medium text-slate-400">
                            Últ. encaixe (8)
                          </span>
                          <span className="block text-xs font-medium text-slate-600 font-mono-tabular whitespace-nowrap">
                            {formatDateTimeBr(item.lastEncaixeAt)}
                          </span>
                        </div>

                        {isOwn && (
                          <button
                            type="button"
                            disabled={busyAction !== null}
                            onClick={() => runAction('desistir', () => driverDesistirFirestore(myUnitId))}
                            className="min-h-[38px] px-3 py-1.5 text-xs font-semibold rounded-lg border border-red-300 bg-white text-red-700 hover:bg-red-50 whitespace-nowrap cursor-pointer"
                          >
                            Desistir
                          </button>
                        )}

                        {board.canAdminManualEncaixe && (
                          <button
                            type="button"
                            disabled={busyAction !== null}
                            onClick={() =>
                              runAction(`manual-${item.unitId}`, () =>
                                adminManualEncaixeFirestore(item.unitId)
                              )
                            }
                            className="inline-flex items-center gap-1 min-h-[38px] px-3 py-1.5 text-xs font-semibold rounded-lg bg-amber-600 text-white hover:bg-amber-700 whitespace-nowrap cursor-pointer"
                          >
                            <UserPlus className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                            <span>Encaixe manual</span>
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </section>
        )}

        {/* Entraram na plataforma */}
        <section>
          <SectionHeader
            title="Entraram na plataforma"
            countText={`${board.plataforma.length}`}
            explanation="Unidades que saíram dos encaixes para a plataforma aparecem riscadas abaixo com o horário de entrada. Elas retornam ao cadastro mostrando o último encaixe."
          />

          <div className="rounded-2xl border border-slate-200 bg-white divide-y divide-slate-100">
            {board.plataforma.length === 0 ? (
              <div className="p-4 text-sm text-slate-500">Nenhuma unidade entrou na plataforma ainda.</div>
            ) : (
              board.plataforma.map((item) => (
                <div
                  key={item.entryId}
                  className="flex items-center justify-between gap-2 px-3 py-2.5 sm:px-4 sm:py-3"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" aria-hidden="true" />
                    <span className="text-sm font-semibold text-slate-500 line-through font-mono-tabular shrink-0">
                      {item.unitCode}
                    </span>
                    <span className="text-sm text-slate-500 line-through truncate">
                      {item.unitName}
                    </span>
                  </div>

                  <div className="flex flex-col items-end text-right text-xs text-slate-500 font-mono-tabular whitespace-nowrap shrink-0">
                    <span>
                      {item.platformReason === 'adiantou' && (
                        <span className="font-sans font-medium text-amber-700">Adiantou · </span>
                      )}
                      {item.platformReason === 'abertura_4h' && (
                        <span className="font-sans font-medium text-blue-700">Abertura 04h · </span>
                      )}
                      Plat.: {formatTimeBr(item.platformAt)}
                    </span>
                    <span className="text-[11px] text-slate-400">
                      Encaixe (8): {formatDateTimeBr(item.encaixadoAt ?? item.lastEncaixeAt)}
                    </span>
                  </div>
                </div>
              ))
            )}
          </div>
        </section>
      </div>

      {/* Section 4: Cadastro das unidades */}
      <section>
        <SectionHeader
          title="Cadastro das unidades"
          countText={`${board.cadastro.length} visíveis`}
          explanation="Lista ordenada pelo número da unidade com dia e hora do último encaixe. Unidades atualmente encaixadas ficam ocultas aqui até entrarem na plataforma."
          rightSlot={
            <div className="flex items-center gap-2">
              {user.role === 'admin' && (
                <button
                  type="button"
                  onClick={() => {
                    setShowAddUnit((prev) => !prev);
                    setAddUnitFeedback(null);
                  }}
                  className="inline-flex items-center gap-1 min-h-[36px] px-3 py-1.5 text-xs sm:text-sm font-semibold rounded-lg bg-blue-700 text-white hover:bg-blue-800 whitespace-nowrap cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  <span className="hidden sm:inline">Cadastrar unidade</span>
                  <span className="sm:hidden">Nova</span>
                </button>
              )}
              <div className="relative w-32 sm:w-52">
                <Search
                  className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-slate-400"
                  aria-hidden="true"
                />
                <input
                  type="search"
                  value={cadastroSearch}
                  onChange={(e) => setCadastroSearch(e.target.value)}
                  placeholder="Buscar..."
                  aria-label="Buscar unidade no cadastro"
                  className="w-full min-h-[36px] rounded-lg border border-slate-300 bg-white pl-8 pr-2.5 py-1 text-xs sm:text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none"
                />
              </div>
            </div>
          }
        />

        {user.role === 'admin' && showAddUnit && (
          <form
            onSubmit={handleBoardAddUnit}
            className="mb-3 rounded-2xl border border-blue-200 bg-white p-3.5 sm:p-4 space-y-3"
          >
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-slate-900">Cadastrar nova unidade</h3>
              <button
                type="button"
                onClick={() => setShowAddUnit(false)}
                className="text-xs font-semibold text-slate-500 hover:text-slate-900 cursor-pointer"
              >
                Fechar
              </button>
            </div>
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-4">
              <input
                type="text"
                inputMode="numeric"
                value={newUnitNum}
                onChange={(e) => setNewUnitNum(e.target.value.replace(/\D/g, ''))}
                placeholder="Número (ex: 70)"
                aria-label="Número da nova unidade"
                className="min-h-[42px] rounded-xl border border-slate-300 px-3 py-2 text-sm font-mono-tabular"
                required
              />
              <input
                type="text"
                maxLength={60}
                value={newUnitName}
                onChange={(e) => setNewUnitName(e.target.value)}
                placeholder="Nome do motorista"
                aria-label="Nome da nova unidade"
                className="sm:col-span-2 min-h-[42px] rounded-xl border border-slate-300 px-3 py-2 text-sm"
                required
              />
              <div className="flex gap-2">
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={4}
                  value={newUnitPin}
                  onChange={(e) => setNewUnitPin(e.target.value.replace(/\D/g, '').slice(0, 4))}
                  placeholder="PIN 4 díg."
                  aria-label="PIN de 4 dígitos"
                  className="w-full min-h-[42px] rounded-xl border border-slate-300 px-3 py-2 text-sm font-mono-tabular"
                  required
                />
                <button
                  type="submit"
                  disabled={busyAction !== null}
                  className="min-h-[42px] px-3.5 py-2 text-xs sm:text-sm font-semibold rounded-xl bg-blue-700 text-white hover:bg-blue-800 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Salvar
                </button>
              </div>
            </div>
            {addUnitFeedback && (
              <p className="text-xs font-medium text-red-700">{addUnitFeedback}</p>
            )}
          </form>
        )}

        {filteredCadastro.length === 0 ? (
          <div className="rounded-2xl border border-slate-200 bg-white p-4 text-sm text-slate-500">
            Nenhuma unidade encontrada para "{cadastroSearch}".
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {filteredCadastro.map((unit) => {
              const isOwn = user.role === 'driver' && user.unitId === unit.id;
              return (
                <div
                  key={unit.id}
                  className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-2.5 ${
                    isOwn ? 'border-blue-300 bg-blue-50/40' : 'border-slate-200 bg-white'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="flex items-baseline gap-2 min-w-0">
                      <span className="text-sm font-bold text-slate-900 font-mono-tabular shrink-0">
                        {unit.code}
                      </span>
                      <span className="text-sm font-semibold text-slate-800 truncate">
                        {unit.name}
                      </span>
                    </div>
                    {unit.inEspera && (
                      <p className="mt-0.5 text-[11px] font-medium text-amber-700">Na espera</p>
                    )}
                  </div>

                  <div className="flex items-center gap-2.5 shrink-0">
                    <div className="text-right">
                      <span className="block text-[10px] font-medium text-slate-400">
                        Últ. encaixe (8)
                      </span>
                      <span className="block text-xs font-medium text-slate-600 font-mono-tabular whitespace-nowrap">
                        {formatDateTimeBr(unit.lastEncaixeAt)}
                      </span>
                    </div>

                    {isOwn && !unit.inEspera && (
                      <button
                        type="button"
                        disabled={busyAction !== null}
                        onClick={() => runAction('join', () => driverJoinQueueFirestore(myUnitId))}
                        className="min-h-[38px] px-3 py-1.5 text-xs font-semibold rounded-lg bg-blue-700 text-white hover:bg-blue-800 whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        Disponível
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </main>
  );
}
