import { useState } from 'react';
import { WarningTriangle, Xmark } from 'iconoir-react';

interface Props {
  title: string;
  description: string;
  confirmLabel: string;
  danger?: boolean;
  /** When set, user must type this exact phrase before the confirm button unlocks (Anti-Footgun). */
  confirmKeyword?: string;
  /** Optional reason input shown when the action accepts an audit log reason. */
  showReasonInput?: boolean;
  reasonPlaceholder?: string;
  busy?: boolean;
  onConfirm: (reason: string) => void | Promise<void>;
  onCancel: () => void;
}

/**
 * Reusable 2-step confirmation dialog for destructive or high-privilege admin operations
 * (account suspension, club deletion, role change, and enabling maintenance mode).
 */
export function ConfirmActionModal({
  title,
  description,
  confirmLabel,
  danger = false,
  confirmKeyword,
  showReasonInput = false,
  reasonPlaceholder = 'Nhập lý do thao tác (lưu vào nhật ký bảo mật)...',
  busy = false,
  onConfirm,
  onCancel,
}: Props) {
  const [typed, setTyped] = useState('');
  const [reason, setReason] = useState('');

  const keywordMatched = !confirmKeyword || typed.trim() === confirmKeyword.trim();

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 p-0 sm:p-4">
      <div className="animate-modal-pop w-full max-w-md rounded-t-2xl sm:rounded-2xl bg-card border border-subtle p-5 space-y-4">
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-2">
            <div
              className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                danger
                  ? 'bg-status-danger-bg text-status-danger'
                  : 'bg-status-playing-bg text-status-playing'
              }`}
            >
              <WarningTriangle className="w-4 h-4" />
            </div>
            <h3 className="text-base font-semibold">{title}</h3>
          </div>
          <button
            type="button"
            onClick={onCancel}
            aria-label="Đóng"
            className="min-h-[36px] min-w-[36px] rounded-lg flex items-center justify-center text-secondary hover:bg-elevated"
          >
            <Xmark className="w-4 h-4" />
          </button>
        </div>

        <p className="text-xs text-secondary leading-relaxed">{description}</p>

        {showReasonInput && (
          <div>
            <label className="block text-xs font-medium text-secondary mb-1">Lý do (tùy chọn)</label>
            <input
              type="text"
              maxLength={240}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder={reasonPlaceholder}
              className="ps-input w-full"
            />
          </div>
        )}

        {confirmKeyword && (
          <div>
            <label className="block text-xs text-secondary mb-1">
              Nhập chính xác <span className="font-semibold text-primary">{confirmKeyword}</span> để xác nhận
            </label>
            <input
              type="text"
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              placeholder={confirmKeyword}
              className="ps-input w-full"
            />
          </div>
        )}

        <div className="flex gap-2 pt-1">
          <button type="button" onClick={onCancel} className="flex-1 ps-btn-secondary">
            Hủy
          </button>
          <button
            type="button"
            disabled={busy || !keywordMatched}
            onClick={() => onConfirm(reason.trim())}
            className={`flex-1 min-h-[44px] px-4 rounded-xl text-sm font-semibold transition disabled:opacity-45 ${
              danger
                ? 'bg-status-danger text-white hover:opacity-90'
                : 'ps-btn-primary'
            }`}
          >
            {busy ? 'Đang xử lý...' : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
