import { useState, type FormEvent } from 'react';
import { ArrowLeft, Lock, ShieldCheck, Truck, UserPlus } from 'lucide-react';
import { ApiError, loginAdmin, loginDriver, registerUnit } from '../lib/api.ts';
import { unlockAudio } from '../lib/sound.ts';
import type { LoginResponse } from '../types.ts';

interface LoginScreenProps {
  onSuccess: (response: LoginResponse) => void;
}

export function LoginScreen({ onSuccess }: LoginScreenProps) {
  const [tab, setTab] = useState<'driver' | 'admin'>('driver');
  const [registerMode, setRegisterMode] = useState(false);

  const [unitNumber, setUnitNumber] = useState('');
  const [unitName, setUnitName] = useState('');
  const [pin, setPin] = useState('');
  const [username, setUsername] = useState('admin');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const handleTabChange = (next: 'driver' | 'admin') => {
    setTab(next);
    setRegisterMode(false);
    setError(null);
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    unlockAudio();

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
        const res = await registerUnit(cleanUnit, cleanName, cleanPin);
        onSuccess(res);
      } catch (err) {
        if (err instanceof ApiError) {
          setError(err.message);
        } else {
          setError('Não foi possível conectar ao servidor.');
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
        const res = await loginDriver(cleanUnit, cleanPin);
        onSuccess(res);
      } catch (err) {
        if (err instanceof ApiError) {
          setError(err.message);
        } else {
          setError('Não foi possível conectar ao servidor.');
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
      const res = await loginAdmin(username.trim(), password);
      onSuccess(res);
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message);
      } else {
        setError('Não foi possível conectar ao servidor.');
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <main className="flex flex-1 items-center justify-center px-4 py-8 sm:py-12">
      <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 sm:p-8 shadow-sm">
        <div className="mb-6">
          <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900">
            {registerMode ? 'Cadastrar unidade' : 'Entrar no Controle de Fila'}
          </h1>
          <p className="mt-1.5 text-sm text-slate-600">
            {registerMode
              ? 'Crie o cadastro da unidade com um PIN de 4 dígitos para acessar a fila.'
              : 'Acesse com o número da sua unidade e PIN, ou entre como administrador.'}
          </p>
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
      </div>
    </main>
  );
}
