import { useCallback, useEffect, useRef, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { AdminPanel } from './components/AdminPanel.tsx';
import { ChangePasswordScreen } from './components/ChangePasswordScreen.tsx';
import { Header } from './components/Header.tsx';
import { LoginScreen } from './components/LoginScreen.tsx';
import { QueueBoard } from './components/QueueBoard.tsx';
import { ApiError, fetchBoard, logout } from './lib/api.ts';
import type { AuthUser, BoardState, LoginResponse } from './types.ts';

const POLL_INTERVAL_MS = 2500;

export default function App() {
  const [token, setToken] = useState<string | null>(null);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [board, setBoard] = useState<BoardState | null>(null);
  const [loadingBoard, setLoadingBoard] = useState(false);
  const [boardError, setBoardError] = useState<string | null>(null);
  const [activeView, setActiveView] = useState<'board' | 'admin'>('board');

  const sessionGenRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);

  const handleLogout = useCallback(() => {
    sessionGenRef.current += 1;
    abortRef.current?.abort();
    abortRef.current = null;

    const activeToken = token;
    setToken(null);
    setUser(null);
    setBoard(null);
    setBoardError(null);
    setLoadingBoard(false);
    setActiveView('board');

    if (activeToken) {
      logout(activeToken).catch(() => {
        // Ignore network errors during logout
      });
    }
  }, [token]);

  const handleLoginSuccess = useCallback((res: LoginResponse) => {
    sessionGenRef.current += 1;
    abortRef.current?.abort();
    abortRef.current = null;

    setBoard(null);
    setBoardError(null);
    setActiveView('board');
    setToken(res.token);
    setUser(res.user);
  }, []);

  const handlePasswordChanged = useCallback((updatedUser: AuthUser) => {
    setBoardError(null);
    setUser(updatedUser);
  }, []);

  const loadBoard = useCallback(
    async (isInitial: boolean) => {
      if (!token || !user || user.mustChangePassword) return;
      const gen = sessionGenRef.current;

      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      if (isInitial) {
        setLoadingBoard(true);
      }

      try {
        const nextBoard = await fetchBoard(token, controller.signal);
        if (gen !== sessionGenRef.current || controller.signal.aborted) return;
        setBoard(nextBoard);
        setBoardError(null);
      } catch (err) {
        if (gen !== sessionGenRef.current || controller.signal.aborted) return;
        if (err instanceof DOMException && err.name === 'AbortError') return;

        if (err instanceof ApiError && err.status === 401) {
          handleLogout();
          return;
        }
        setBoardError('O quadro não carregou. Verifique sua conexão com o servidor.');
      } finally {
        if (gen === sessionGenRef.current && !controller.signal.aborted && isInitial) {
          setLoadingBoard(false);
        }
      }
    },
    [token, user, handleLogout]
  );

  useEffect(() => {
    if (!token || !user || user.mustChangePassword) {
      return;
    }

    loadBoard(true);
    const timer = window.setInterval(() => {
      loadBoard(false);
    }, POLL_INTERVAL_MS);

    return () => {
      window.clearInterval(timer);
      abortRef.current?.abort();
    };
  }, [token, user, loadBoard]);

  const showLogin = !token || !user;
  const showForcePasswordChange = Boolean(token && user?.role === 'admin' && user.mustChangePassword);

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900">
      <Header
        user={user}
        activeView={activeView}
        onToggleAdminView={
          user?.role === 'admin' && !user.mustChangePassword
            ? () => setActiveView((prev) => (prev === 'admin' ? 'board' : 'admin'))
            : undefined
        }
        onLogout={!showLogin ? handleLogout : undefined}
      />

      {showLogin ? (
        <LoginScreen onSuccess={handleLoginSuccess} />
      ) : showForcePasswordChange && token ? (
        <ChangePasswordScreen token={token} onPasswordChanged={handlePasswordChanged} />
      ) : loadingBoard && !board ? (
        <main className="mx-auto w-full max-w-7xl px-4 py-8 sm:px-6">
          <div className="rounded-2xl border border-slate-200 bg-white p-6 text-sm text-slate-600">
            Carregando quadro da fila...
          </div>
        </main>
      ) : boardError && !board ? (
        <main className="mx-auto w-full max-w-7xl px-4 py-8 sm:px-6">
          <div className="rounded-2xl border border-red-200 bg-white p-6 space-y-3">
            <p className="text-sm font-semibold text-red-800">{boardError}</p>
            <button
              type="button"
              onClick={() => loadBoard(true)}
              className="inline-flex items-center gap-2 min-h-[42px] px-4 py-2 text-sm font-semibold rounded-xl bg-blue-700 text-white hover:bg-blue-800 cursor-pointer"
            >
              <RefreshCw className="w-4 h-4" aria-hidden="true" />
              <span>Tentar novamente</span>
            </button>
          </div>
        </main>
      ) : board && token && user ? (
        <>
          {boardError && (
            <div className="mx-auto mt-3 w-full max-w-7xl px-3 sm:px-6">
              <div className="flex items-center justify-between gap-3 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2 text-xs sm:text-sm font-medium text-red-800">
                <span>{boardError}</span>
                <button
                  type="button"
                  onClick={() => loadBoard(false)}
                  className="font-semibold underline hover:no-underline whitespace-nowrap cursor-pointer"
                >
                  Tentar novamente
                </button>
              </div>
            </div>
          )}

          {activeView === 'admin' && user.role === 'admin' ? (
            <AdminPanel
              token={token}
              board={board}
              onBoardUpdate={(next) => setBoard(next)}
            />
          ) : (
            <QueueBoard
              token={token}
              user={user}
              board={board}
              onBoardUpdate={(next) => setBoard(next)}
            />
          )}
        </>
      ) : null}
    </div>
  );
}
