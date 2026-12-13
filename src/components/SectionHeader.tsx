import { useState, type ReactNode } from 'react';
import { Info } from 'lucide-react';

interface SectionHeaderProps {
  title: string;
  countText?: string;
  explanation: string;
  rightSlot?: ReactNode;
}

export function SectionHeader({ title, countText, explanation, rightSlot }: SectionHeaderProps) {
  const [open, setOpen] = useState(false);

  return (
    <div className="mb-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <h2 className="text-base sm:text-lg font-bold text-slate-900 truncate">{title}</h2>
          {countText && (
            <span className="text-xs sm:text-sm font-medium text-slate-500 font-mono-tabular whitespace-nowrap shrink-0">
              · {countText}
            </span>
          )}
          <button
            type="button"
            onClick={() => setOpen((prev) => !prev)}
            aria-expanded={open}
            aria-label={`Explicação da seção ${title}`}
            title="Ver regra desta seção"
            className="inline-flex h-8 w-8 sm:h-7 sm:w-7 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-200/70 hover:text-slate-900 transition-colors shrink-0 cursor-pointer"
          >
            <Info className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>
        {rightSlot && <div className="shrink-0">{rightSlot}</div>}
      </div>

      {/* Desktop always shows concise explanation; mobile shows only when ⓘ is tapped */}
      <p className="hidden md:block mt-0.5 text-xs text-slate-600">{explanation}</p>
      {open && (
        <div className="mt-2 rounded-xl border border-slate-200 bg-slate-100/80 px-3 py-2 text-xs text-slate-700 md:hidden">
          {explanation}
        </div>
      )}
    </div>
  );
}
