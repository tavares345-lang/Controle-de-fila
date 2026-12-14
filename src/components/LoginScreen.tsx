import { useState, type FormEvent } from 'react';
import { signInWithPopup, signOut, type User as FirebaseUser } from 'firebase/auth';
import { ArrowLeft, Lock, LogOut, ShieldCheck, Truck, UserPlus } from 'lucide-react';
import { auth, googleProvider } from '../lib/firebase.ts';
import {
  loginAdminWithFirestore,
  loginDriverWithFirestore,
  QueueRuleError,
  registerDriverUnitWithFirestore,
} from '../lib/firestoreQueue.ts';
import { unlockAudio } from '../lib/sound.ts';
import type { AuthUser } from '../types.ts';

interface LoginScreenProps {
  authReady: boolean;
  firebaseUser: FirebaseUser | null;
  onSuccess: (user: AuthUser) => void;
}

export function LoginScreen({ authReady, firebaseUser, onSuccess }: LoginScreenProps) {
  const [tab, setTab] = useState<'driver' | 'admin'>('driver');
  const [registerMode, setRegisterMode] = useState(false);

  const [unitNumber, setUnitNumber] = useState('');
  const [unitName, setUnitName] = useState('');
  const [pin, setPin] = useState('');
  const [username, setUsername] = useState('admin');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);

  const handleTabChange = (next: 'driver' | 'admin') => {
    setTab(next);
    setRegisterMode(false);
    setError(null);
  };

  const handleGoogleConnect = async () => {
    setError(null);
    unlockAudio();
    setGoogleLoading(true);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      const code = typeof err === 'object' && err !== null && 'code' in err ? String((err as { code: unknown }).code) : '';
      if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
        setError('Conexão cancelada. Clique no botão novamente para entrar com sua conta Google.');
      } else if (code === 'auth/popup-blocked') {
        setError('O navegador bloqueou a janela do Google. Permita pop-ups e tente novamente.');
      } else {
        setError('Não foi possível conectar com a conta Google. Tente novamente.');
      }
    } finally {
      setGoogleLoading(false);
    }
  };

  const handleGoogleDisconnect = async () => {
    setError(null);
    try {
      await signOut(auth);
    } catch {
      // Ignore signOut errors
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    unlockAudio();

    if (!firebaseUser || !firebaseUser.emailVerified) {
      setError('Conecte sua conta Google verificada antes de entrar.');
      return;
    }

    if (tab === 'driver' && registerMode) {
      const cleanUnit = unitNumber.trim();
      const cleanName = unitName.trim();
      const cleanPin = pin.trim();

      if (!/^\d+$/.test(cleanUnit) || Number.parseInt(cleanUnit, 10) <= 0) {
        setError('Informe um número de unidade válido.');
        return;
      }
      if (!cleanName) {
        setError('Informe o nome do motorista ou da unidade.');
        return;
      }
      if (!/^\d{4}$/.test(cleanPin)) {
        setError('O PIN da unidade deve ter exatamente 4 dígitos numéricos.');
        return;
      }

      setLoading(true);
      try {
        const res = await registerDriverUnitWithFirestore(firebaseUser, cleanUnit, cleanName, cleanPin);
        onSuccess(res);
      } catch (err) {
        if (err instanceof QueueRuleError) {
          setError(err.message);
        } else {
          setError('Não foi possível cadastrar no banco de dados. Tente novamente.');
        }
      } finally {
        setLoading(false);
      }
      return;
    }

    if (tab === 'driver') {
      const cleanUnit = unitNumber.trim();
      const cleanPin = pin.trim();
      if (!/^\d+$/.test(cleanUnit) || !/^\d{4}$/.test(cleanPin)) {
        setError('Unidade, PIN ou senha inválidos.');
        return;
      }

      setLoading(true);
      try {
        const res = await loginDriverWithFirestore(firebaseUser, cleanUnit, cleanPin);
        onSuccess(res);
      } catch (err) {
        if (err instanceof QueueRuleError) {
          setError(err.message);
        } else {
          setError('Não foi possível conectar ao banco de dados.');
        }
      } finally {
        setLoading(false);
      }
      return;
    }

    // Admin login: accepts alphanumeric password, NO 4-digit validation
    if (!username.trim() || !password) {
      setError('Unidade, PIN ou senha inválidos.');
      return;
    }

    setLoading(true);
    try {
      const res = await loginAdminWithFirestore(firebaseUser, username.trim(), password);
      onSuccess(res);
    } catch (err) {
      if (err instanceof QueueRuleError) {
        setError(err.message);
      } else {
        setError('Não foi possível conectar ao banco de dados.');
      }
    } finally {
      setLoading(false);
    }
  };

  const isGoogleConnected = Boolean(firebaseUser && firebaseUser.emailVerified);

  return (
    <main className="flex flex-1 items-center justify-center px-4 py-8 sm:py-12">
      <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 sm:p-8 shadow-sm">
        <div className="mb-6">
          <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900">
            {registerMode ? 'Cadastrar unidade' : 'Entrar no Controle de Fila'}
          </h1>
          <p className="mt-1.5 text-sm text-slate-600">
            {!isGoogleConnected
              ? 'Conecte sua conta Google para sincronizar o quadro da COOTRAMO ao vivo.'
              : registerMode
                ? 'Crie o cadastro da unidade com um PIN de 4 dígitos para acessar a fila.'
                : 'Acesse com o número da sua unidade e PIN, ou entre como administrador.'}
          </p>
        </div>

        {!authReady ? (
          <div className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-600">
            Verificando conexão...
          </div>
        ) : !isGoogleConnected ? (
          <div className="space-y-4">
            {error && (
              <div
                role="alert"
                className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm font-medium text-red-800"
              >
                {error}
              </div>
            )}

            <button
              type="button"
              onClick={handleGoogleConnect}
              disabled={googleLoading}
              className="w-full min-h-[48px] inline-flex items-center justify-center gap-2.5 rounded-xl border border-slate-300 bg-white px-4 py-3 text-base font-semibold text-slate-900 hover:bg-slate-50 disabled:opacity-60 transition-colors cursor-pointer"
            >
              <svg className="w-5 h-5 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                <path
                  fill="#4285F4"
                  d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
                />
                <path
                  fill="#34A853"
                  d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
                />
                <path
                  fill="#FBBC05"
                  d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
                />
                <path
                  fill="#EA4335"
                  d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
                />
              </svg>
              <span>{googleLoading ? 'Conectando...' : 'Conectar com Google'}</span>
            </button>
          </div>
        ) : (
          <>
            <div className="mb-4 flex items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-600">
              <span className="truncate">
                Google: <strong className="text-slate-900">{firebaseUser?.email}</strong>
              </span>
              <button
                type="button"
                onClick={handleGoogleDisconnect}
                className="inline-flex items-center gap-1 font-semibold text-slate-700 hover:text-slate-900 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Trocar conta</span>
              </button>
            </div>

            <div className="mb-6 grid grid-cols-2 gap-1 rounded-xl bg-slate-100 p-1" role="tablist" aria-label="Tipo de acesso">
              <button
                type="button"
                role="tab"
                aria-selected={tab === 'driver'}
                onClick={() => handleTabChange('driver')}
                className={`flex items-center justify-center gap-2 min-h-[44px] rounded-lg px-3 py-2 text-sm font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                  tab === 'driver'
                    ? 'bg-white text-blue-800 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Truck className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>Motorista</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={tab === 'admin'}
                onClick={() => handleTabChange('admin')}
                className={`flex items-center justify-center gap-2 min-h-[44px] rounded-lg px-3 py-2 text-sm font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                  tab === 'admin'
                    ? 'bg-white text-blue-800 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <ShieldCheck className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>Administrador</span>
              </button>
            </div>

            <form onSubmit={handleSubmit} className="space-y-4" noValidate>
              {tab === 'driver' ? (
                <>
                  <div>
                    <label htmlFor="unit-number" className="block text-sm font-semibold text-slate-800 mb-1.5">
                      Número da unidade
                    </label>
                    <input
                      id="unit-number"
                      type="text"
                      inputMode="numeric"
                      autoComplete="username"
                      value={unitNumber}
                      onChange={(e) => setUnitNumber(e.target.value.replace(/\D/g, ''))}
                      placeholder="Ex: 01, 15, 43"
                      className="w-full min-h-[46px] rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-base font-mono-tabular text-slate-900 placeholder:font-sans placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
                      required
                    />
                  </div>

                  {registerMode && (
                    <div>
                      <label htmlFor="unit-name" className="block text-sm font-semibold text-slate-800 mb-1.5">
                        Nome do motorista
                      </label>
                      <input
                        id="unit-name"
                        type="text"
                        maxLength={60}
                        value={unitName}
                        onChange={(e) => setUnitName(e.target.value)}
                        placeholder="Ex: Carlos Silva"
                        className="w-full min-h-[46px] rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-base text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
                        required
                      />
                    </div>
                  )}

                  <div>
                    <label htmlFor="unit-pin" className="block text-sm font-semibold text-slate-800 mb-1.5">
                      {registerMode ? 'Definir PIN de 4 dígitos' : 'PIN de 4 dígitos'}
                    </label>
                    <input
                      id="unit-pin"
                      type="password"
                      inputMode="numeric"
                      maxLength={4}
                      autoComplete={registerMode ? 'new-password' : 'current-password'}
                      value={pin}
                      onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 4))}
                      placeholder="4 dígitos"
                      className="w-full min-h-[46px] rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-base font-mono-tabular tracking-widest text-slate-900 placeholder:font-sans placeholder:tracking-normal placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
                      required
                    />
                  </div>
                </>
              ) : (
                <>
                  <div>
                    <label htmlFor="admin-username" className="block text-sm font-semibold text-slate-800 mb-1.5">
                      Usuário
                    </label>
                    <input
                      id="admin-username"
                      type="text"
                      autoComplete="username"
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                      placeholder="admin"
                      className="w-full min-h-[46px] rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-base text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
                      required
                    />
                  </div>

                  <div>
                    <label htmlFor="admin-password" className="block text-sm font-semibold text-slate-800 mb-1.5">
                      Senha
                    </label>
                    <input
                      id="admin-password"
                      type="password"
                      autoComplete="current-password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Digite a senha alfanumérica"
                      className="w-full min-h-[46px] rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-base text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
                      required
                    />
                  </div>
                </>
              )}

              {error && (
                <div
                  role="alert"
                  className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm font-medium text-red-800"
                >
                  {error}
                </div>
              )}

              <button
                type="submit"
                disabled={loading}
                className="w-full min-h-[48px] inline-flex items-center justify-center gap-2 rounded-xl bg-blue-700 px-4 py-3 text-base font-semibold text-white hover:bg-blue-800 disabled:opacity-60 transition-colors cursor-pointer"
              >
                {registerMode ? (
                  <UserPlus className="w-4 h-4 shrink-0" aria-hidden="true" />
                ) : (
                  <Lock className="w-4 h-4 shrink-0" aria-hidden="true" />
                )}
                <span>
                  {loading
                    ? registerMode
                      ? 'Cadastrando...'
                      : 'Entrando...'
                    : registerMode
                      ? 'Cadastrar e entrar'
                      : 'Entrar'}
                </span>
              </button>

              {tab === 'driver' && (
                <div className="pt-1 text-center">
                  <button
                    type="button"
                    onClick={() => {
                      setRegisterMode((prev) => !prev);
                      setError(null);
                    }}
                    className="inline-flex items-center justify-center gap-1.5 min-h-[40px] px-3 py-1.5 text-sm font-semibold text-blue-700 hover:text-blue-900 transition-colors cursor-pointer"
                  >
                    {registerMode ? (
                      <>
                        <ArrowLeft className="w-4 h-4 shrink-0" aria-hidden="true" />
                        <span>Voltar para o login</span>
                      </>
                    ) : (
                      <>
                        <UserPlus className="w-4 h-4 shrink-0" aria-hidden="true" />
                        <span>Cadastrar nova unidade</span>
                      </>
                    )}
                  </button>
                </div>
              )}
            </form>
          </>
        )}
      </div>
    </main>
  );
}
