import { useCallback, useEffect, useRef, useState } from 'react';
import { onAuthStateChanged, type User as FirebaseUser } from 'firebase/auth';
import { RefreshCw } from 'lucide-react';
import { AdminPanel } from './components/AdminPanel.tsx';
import { ChangePasswordScreen } from './components/ChangePasswordScreen.tsx';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import { Header } from './components/Header.tsx';
import { LoginScreen } from './components/LoginScreen.tsx';
import { QueueBoard } from './components/QueueBoard.tsx';
import { auth } from './lib/firebase.ts';
import { clearDriverSessionIfAny, subscribeBoardFirestore } from './lib/firestoreQueue.ts';
import type { AuthUser, BoardState } from './types.ts';

function AppContent() {
  const [authReady, setAuthReady] = useState(false);
  const [firebaseUser, setFirebaseUser] = useState<FirebaseUser | null>(null);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [board, setBoard] = useState<BoardState | null>(null);
  const [loadingBoard, setLoadingBoard] = useState(false);
  const [boardError, setBoardError] = useState<string | null>(null);
  const [activeView, setActiveView] = useState<'board' | 'admin'>('board');
  const [subRetryKey, setSubRetryKey] = useState(0);

  const sessionGenRef = useRef(0);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (fbUser) => {
      setFirebaseUser(fbUser);
      setAuthReady(true);
      if (!fbUser) {
        sessionGenRef.current += 1;
        setUser(null);
        setBoard(null);
        setBoardError(null);
        setLoadingBoard(false);
        setActiveView('board');
      }
    });
    return unsubscribe;
  }, []);

  const handleLogout = useCallback(() => {
    sessionGenRef.current += 1;
    const currentFbUser = firebaseUser;

    setUser(null);
    setBoard(null);
    setBoardError(null);
    setLoadingBoard(false);
    setActiveView('board');

    clearDriverSessionIfAny(currentFbUser).catch(() => {
      // Ignore cleanup errors during logout
    });
  }, [firebaseUser]);

  const handleLoginSuccess = useCallback((loggedUser: AuthUser) => {
    sessionGenRef.current += 1;
    setBoard(null);
    setBoardError(null);
    setActiveView('board');
    setUser(loggedUser);
  }, []);

  const handlePasswordChanged = useCallback((updatedUser: AuthUser) => {
    setBoardError(null);
    setUser(updatedUser);
  }, []);

  useEffect(() => {
    if (!firebaseUser || !firebaseUser.emailVerified || !user || user.mustChangePassword) {
      return;
    }

    const gen = sessionGenRef.current;
    setLoadingBoard(true);
    setBoardError(null);

    const unsubscribe = subscribeBoardFirestore(
      user,
      (nextBoard) => {
        if (gen !== sessionGenRef.current) return;
        setBoard(nextBoard);
        setBoardError(null);
        setLoadingBoard(false);
      },
      () => {
        if (gen !== sessionGenRef.current) return;
        setBoardError('O quadro não carregou. Verifique sua conexão com o banco de dados.');
        setLoadingBoard(false);
      }
    );

    return () => {
      unsubscribe();
    };
  }, [firebaseUser, user, subRetryKey]);

  const showLogin = !firebaseUser || !firebaseUser.emailVerified || !user;
  const showForcePasswordChange = Boolean(
    !showLogin && user?.role === 'admin' && user.mustChangePassword
  );

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900">
      <Header
        user={showLogin ? null : user}
        activeView={activeView}
        onToggleAdminView={
          !showLogin && user?.role === 'admin' && !user.mustChangePassword
            ? () => setActiveView((prev) => (prev === 'admin' ? 'board' : 'admin'))
            : undefined
        }
        onLogout={!showLogin ? handleLogout : undefined}
      />

      {showLogin ? (
        <LoginScreen
          authReady={authReady}
          firebaseUser={firebaseUser}
          onSuccess={handleLoginSuccess}
        />
      ) : showForcePasswordChange && firebaseUser ? (
        <ChangePasswordScreen
          firebaseUser={firebaseUser}
          onPasswordChanged={handlePasswordChanged}
        />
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
              onClick={() => setSubRetryKey((prev) => prev + 1)}
              className="inline-flex items-center gap-2 min-h-[42px] px-4 py-2 text-sm font-semibold rounded-xl bg-blue-700 text-white hover:bg-blue-800 cursor-pointer"
            >
              <RefreshCw className="w-4 h-4" aria-hidden="true" />
              <span>Tentar novamente</span>
            </button>
          </div>
        </main>
      ) : board && firebaseUser && user ? (
        <>
          {boardError && (
            <div className="mx-auto mt-3 w-full max-w-7xl px-3 sm:px-6">
              <div className="flex items-center justify-between gap-3 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2 text-xs sm:text-sm font-medium text-red-800">
                <span>{boardError}</span>
                <button
                  type="button"
                  onClick={() => setSubRetryKey((prev) => prev + 1)}
                  className="font-semibold underline hover:no-underline whitespace-nowrap cursor-pointer"
                >
                  Tentar novamente
                </button>
              </div>
            </div>
          )}

          {activeView === 'admin' && user.role === 'admin' ? (
            <AdminPanel firebaseUser={firebaseUser} board={board} />
          ) : (
            <QueueBoard firebaseUser={firebaseUser} user={user} board={board} />
          )}
        </>
      ) : null}
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <AppContent />
    </ErrorBoundary>
  );
}
