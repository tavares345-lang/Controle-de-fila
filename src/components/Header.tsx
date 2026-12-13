import { LogOut, Shield } from 'lucide-react';
import type { AuthUser } from '../types.ts';

interface HeaderProps {
  user: AuthUser | null;
  activeView: 'board' | 'admin';
  onToggleAdminView?: () => void;
  onLogout?: () => void;
}

export function Header({ user, activeView, onToggleAdminView, onLogout }: HeaderProps) {
  return (
    <header className="w-full border-b border-slate-200 bg-white">
      <div className="mx-auto flex max-w-7xl items-center justify-between gap-4 px-4 py-3 sm:px-6">
        <div className="flex items-baseline gap-3 min-w-0">
          <span className="text-2xl sm:text-3xl font-extrabold tracking-tight text-blue-800 whitespace-nowrap shrink-0">
            COOTRAMO
          </span>
          <span className="hidden sm:inline text-sm font-medium text-slate-500 whitespace-nowrap">
            Controle de Fila
          </span>
        </div>

        {user ? (
          <div className="flex items-center gap-2 sm:gap-3 shrink-0">
            <span className="hidden md:inline text-sm font-medium text-slate-600 truncate max-w-[220px]">
              {user.role === 'admin'
                ? 'Administrador'
                : `Unid. ${user.unitCode} · ${user.unitName}`}
            </span>

            {user.role === 'admin' && !user.mustChangePassword && onToggleAdminView && (
              <button
                type="button"
                onClick={onToggleAdminView}
                className={`inline-flex items-center gap-1.5 min-h-[40px] px-3 py-2 text-xs sm:text-sm font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  activeView === 'admin'
                    ? 'bg-blue-700 text-white hover:bg-blue-800'
                    : 'bg-slate-100 text-slate-800 hover:bg-slate-200'
                }`}
              >
                <Shield className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>{activeView === 'admin' ? 'Ver Quadro' : 'Painel Admin'}</span>
              </button>
            )}

            {onLogout && (
              <button
                type="button"
                onClick={onLogout}
                className="inline-flex items-center gap-1.5 min-h-[40px] px-3 py-2 text-xs sm:text-sm font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <LogOut className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>Sair</span>
              </button>
            )}
          </div>
        ) : (
          <span className="text-xs sm:text-sm font-semibold text-slate-500 whitespace-nowrap shrink-0">
            Controle de Fila
          </span>
        )}
      </div>
    </header>
  );
}
