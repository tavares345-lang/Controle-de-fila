import { useState, type FormEvent } from 'react';
import type { User as FirebaseUser } from 'firebase/auth';
import { KeyRound } from 'lucide-react';
import { changeAdminPasswordWithFirestore, QueueRuleError } from '../lib/firestoreQueue.ts';
import type { AuthUser } from '../types.ts';

interface ChangePasswordScreenProps {
  firebaseUser: FirebaseUser;
  onPasswordChanged: (user: AuthUser) => void;
}

export function ChangePasswordScreen({ firebaseUser, onPasswordChanged }: ChangePasswordScreenProps) {
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);

    if (newPassword.length < 6) {
      setError('A nova senha deve ter pelo menos 6 caracteres.');
      return;
    }
    if (newPassword === 'fila2026') {
      setError('Escolha uma senha diferente da senha inicial padrão.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setError('As senhas digitadas não conferem.');
      return;
    }

    setLoading(true);
    try {
      const updatedUser = await changeAdminPasswordWithFirestore(firebaseUser, newPassword);
      onPasswordChanged(updatedUser);
    } catch (err) {
      if (err instanceof QueueRuleError) {
        setError(err.message);
      } else {
        setError('Não foi possível salvar a nova senha.');
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <main className="flex flex-1 items-center justify-center px-4 py-8 sm:py-12">
      <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 sm:p-8 shadow-sm">
        <div className="mb-5 flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-amber-50 border border-amber-200 text-amber-700 shrink-0">
            <KeyRound className="w-5 h-5" aria-hidden="true" />
          </div>
          <div>
            <h1 className="text-lg sm:text-xl font-bold text-slate-900">
              Troca obrigatória de senha
            </h1>
            <p className="text-xs sm:text-sm text-slate-600">
              Primeiro acesso do administrador
            </p>
          </div>
        </div>

        <p className="mb-5 text-sm text-slate-700 leading-relaxed">
          Para proteger o acesso administrativo, defina uma nova senha alfanumérica antes de abrir o quadro da fila.
        </p>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label htmlFor="first-new-pass" className="block text-sm font-semibold text-slate-800 mb-1.5">
              Nova senha (mínimo 6 caracteres)
            </label>
            <input
              id="first-new-pass"
              type="password"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              placeholder="Digite a nova senha"
              className="w-full min-h-[46px] rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-base text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
              required
            />
          </div>

          <div>
            <label htmlFor="first-confirm-pass" className="block text-sm font-semibold text-slate-800 mb-1.5">
              Confirmar nova senha
            </label>
            <input
              id="first-confirm-pass"
              type="password"
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              placeholder="Repita a nova senha"
              className="w-full min-h-[46px] rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-base text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
              required
            />
          </div>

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
            className="w-full min-h-[48px] rounded-xl bg-blue-700 px-4 py-3 text-base font-semibold text-white hover:bg-blue-800 disabled:opacity-60 transition-colors cursor-pointer"
          >
            {loading ? 'Salvando...' : 'Salvar senha e entrar'}
          </button>
        </form>
      </div>
    </main>
  );
}
