import React from 'react';
import { AlertTriangle } from 'lucide-react';

interface ConfirmDialogProps {
  open: boolean;
  title: string;
  description: string;
  confirmLabel: string;
  cancelLabel?: string;
  tone?: 'danger' | 'primary';
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export const ConfirmDialog: React.FC<ConfirmDialogProps> = ({
  open,
  title,
  description,
  confirmLabel,
  cancelLabel = 'Cancel',
  tone = 'danger',
  busy = false,
  onConfirm,
  onCancel,
}) => {
  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/45 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="confirm-dialog-title"
      aria-describedby="confirm-dialog-desc"
    >
      <div className="w-full max-w-md bg-white border border-[#E5E0D8] rounded-xl p-6 space-y-5 shadow-lg">
        <div className="flex items-start gap-3">
          <div
            className={`w-10 h-10 rounded-lg flex items-center justify-center shrink-0 ${
              tone === 'danger'
                ? 'bg-[#FEF3F2] text-[#B42318]'
                : 'bg-[#ECF5F0] text-[#1E6B4B]'
            }`}
          >
            <AlertTriangle className="w-5 h-5" aria-hidden="true" />
          </div>
          <div className="space-y-1.5">
            <h2
              id="confirm-dialog-title"
              className="font-display text-xl font-semibold text-[#1C201E]"
            >
              {title}
            </h2>
            <p id="confirm-dialog-desc" className="text-base text-[#525853]">
              {description}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap justify-end gap-3 pt-2">
          <button
            type="button"
            disabled={busy}
            onClick={onCancel}
            className="min-h-[44px] px-4 py-2 rounded-lg border border-[#CFC8BC] bg-white text-base font-medium text-[#1C201E] hover:bg-[#F3EFE7] transition-colors disabled:opacity-50"
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={onConfirm}
            className={`min-h-[44px] px-5 py-2 rounded-lg text-white text-base font-semibold transition-colors disabled:opacity-50 ${
              tone === 'danger'
                ? 'bg-[#B42318] hover:bg-[#912018]'
                : 'bg-[#1E6B4B] hover:bg-[#17543B]'
            }`}
          >
            {busy ? 'Working...' : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
};
