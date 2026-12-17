/**
 * Empty-state prompt rendered on club-dependent tabs (Live, History, Roster)
 * whenever an authenticated user does not belong to any club yet.
 * Expands into an inline form to create the user's first club without leaving the tab.
 */
import { useState } from 'react';
import { Community, Plus, Xmark } from 'iconoir-react';

interface Props {
  sectionName: string;
  onCreateClub: (name: string) => Promise<void>;
}

export function NoClubEmptyState({ sectionName, onCreateClub }: Props) {
  const [openForm, setOpenForm] = useState(false);
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) return;
    setError(null);
    setSaving(true);
    try {
      await onCreateClub(name.trim());
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể tạo Câu lạc bộ.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="animate-stage-in min-h-[60vh] flex items-center justify-center">
      <div className="w-full max-w-md ps-card p-7 sm:p-8 text-center space-y-5">
        <div className="w-14 h-14 rounded-2xl bg-accent-soft border border-accent-border text-accent flex items-center justify-center mx-auto">
          <Community className="w-7 h-7" />
        </div>

        <div className="space-y-1.5">
          <p className="text-xs font-medium uppercase tracking-wider text-accent">{sectionName}</p>
          <h2 className="text-xl font-semibold">Bắt đầu không gian CLB của riêng bạn</h2>
          <p className="text-sm text-secondary leading-relaxed">
            Tạo Câu lạc bộ để lưu danh bạ thành viên, theo dõi trình độ, lưu lịch sử 10 buổi gần nhất và chia sẻ link trực tiếp cho cả sân.
          </p>
        </div>

        {!openForm ? (
          <button
            type="button"
            onClick={() => setOpenForm(true)}
            className="w-full min-h-[50px] ps-btn-primary !rounded-2xl text-sm flex items-center justify-center gap-2"
          >
            <Plus className="w-5 h-5" />
            <span>Tạo Câu Lạc Bộ Mới Của Bạn!</span>
          </button>
        ) : (
          <form onSubmit={handleSubmit} className="animate-modal-pop space-y-3 text-left pt-1">
            <div className="flex items-center justify-between">
              <label className="text-xs font-medium text-secondary">Tên Câu lạc bộ</label>
              <button
                type="button"
                onClick={() => setOpenForm(false)}
                className="text-muted hover:text-primary"
              >
                <Xmark className="w-4 h-4" />
              </button>
            </div>
            <input
              type="text"
              required
              autoFocus
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="VD: CLB Pickleball Thủ Đức"
              className="ps-input w-full !min-h-[48px] text-base"
            />
            {error && <p className="text-xs text-status-danger">{error}</p>}
            <button
              type="submit"
              disabled={saving}
              className="w-full min-h-[46px] ps-btn-primary !rounded-xl text-sm"
            >
              {saving ? 'Đang tạo...' : 'Xác nhận tạo CLB'}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
