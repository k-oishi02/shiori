import { CheckCircle2, AlertCircle, Info, X } from 'lucide-react';

export interface ToastItem {
  id: string;
  message: string;
  kind: 'success' | 'error' | 'info';
}

export function ToastStack({
  toasts,
  onDismiss,
}: {
  toasts: ToastItem[];
  onDismiss: (id: string) => void;
}) {
  if (!toasts.length) return null;
  return (
    <div className="pointer-events-none fixed top-[72px] left-1/2 z-[100] flex -translate-x-1/2 flex-col items-center gap-2">
      {toasts.map((toast) => {
        const Icon =
          toast.kind === 'error' ? AlertCircle : toast.kind === 'success' ? CheckCircle2 : Info;
        const tone =
          toast.kind === 'error'
            ? 'border-rose-200 bg-rose-50/95 text-rose-900'
            : toast.kind === 'success'
              ? 'border-emerald-200 bg-emerald-50/95 text-emerald-950'
              : 'border-slate-200 bg-white/95 text-slate-900';
        return (
          <div
            key={toast.id}
            role="status"
            className={`pointer-events-none flex max-w-[min(28rem,calc(100vw-2rem))] items-center gap-2.5 rounded-full border px-4 py-2.5 text-sm font-medium shadow-lg backdrop-blur-xl animate-popover-in ${tone}`}
          >
            <Icon className="h-4 w-4 shrink-0" />
            <span className="leading-snug">{toast.message}</span>
            <button
              type="button"
              onClick={() => onDismiss(toast.id)}
              className="pointer-events-auto ml-1 rounded-full p-0.5 opacity-60 transition hover:opacity-100"
              aria-label="閉じる"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        );
      })}
    </div>
  );
}
