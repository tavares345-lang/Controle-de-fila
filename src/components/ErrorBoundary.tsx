import { Component, type ErrorInfo, type ReactNode } from 'react';
import { RefreshCw } from 'lucide-react';

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = {
    hasError: false,
    message: '',
  };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    let message = 'Ocorreu um erro inesperado ao carregar o Controle de Fila.';
    try {
      const parsed = JSON.parse(error.message) as { error?: string };
      if (parsed?.error) {
        if (parsed.error.toLowerCase().includes('permission')) {
          message = 'Sem permissão para acessar esta operação no banco de dados. Entre novamente para continuar.';
        } else {
          message = parsed.error;
        }
      }
    } catch {
      if (error.message) {
        message = error.message;
      }
    }
    return { hasError: true, message };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('Uncaught UI error:', error, info);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900">
          <header className="w-full border-b border-slate-200 bg-white">
            <div className="mx-auto flex max-w-7xl items-center justify-between gap-4 px-4 py-3 sm:px-6">
              <span className="text-2xl sm:text-3xl font-extrabold tracking-tight text-blue-800 whitespace-nowrap">
                COOTRAMO
              </span>
              <span className="text-xs sm:text-sm font-semibold text-slate-500 whitespace-nowrap">
                Controle de Fila
              </span>
            </div>
          </header>
          <main className="flex flex-1 items-center justify-center px-4 py-8">
            <div className="w-full max-w-md rounded-2xl border border-red-200 bg-white p-6 space-y-4">
              <h1 className="text-lg font-bold text-slate-900">Não foi possível continuar</h1>
              <p className="text-sm text-slate-700">{this.state.message}</p>
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="inline-flex items-center gap-2 min-h-[44px] px-4 py-2 text-sm font-semibold rounded-xl bg-blue-700 text-white hover:bg-blue-800 cursor-pointer"
              >
                <RefreshCw className="w-4 h-4" aria-hidden="true" />
                <span>Recarregar página</span>
              </button>
            </div>
          </main>
        </div>
      );
    }

    return this.props.children;
  }
}
