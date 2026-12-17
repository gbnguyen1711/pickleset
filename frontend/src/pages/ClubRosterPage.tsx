/**
 * Club member directory ("Thành viên") and Co-host access management page.
 * Supports creating/editing/deleting club players with REC & optional DUPR ratings,
 * estimating ratings via `SkillSelfCheckModal`, and (for `HOST` role only) granting/revoking Co-host admins.
 */
import { useState } from 'react';
import { createPortal } from 'react-dom';
import { ControlSlider, EditPencil, Group, Plus, Shield, Trash, UserPlus } from 'iconoir-react';
import { api } from '../api';
import {
  formatRating,
  type Club,
  type ClubAdmin,
  type Gender,
  type Player,
  type RatingDisplayMode,
} from '../types';
import { SkillSelfCheckModal } from '../components/SkillSelfCheckModal';
import { PlayerAvatar } from '../components/PlayerAvatar';

interface Props {
  club: Club;
  players: Player[];
  admins: ClubAdmin[];
  ratingMode: RatingDisplayMode;
  onRatingModeChange: (mode: RatingDisplayMode) => void;
  onRefresh: () => Promise<void>;
}

export function ClubRosterPage({
  club,
  players,
  admins,
  ratingMode,
  onRatingModeChange,
  onRefresh,
}: Props) {
  const [editing, setEditing] = useState<Player | null>(null);
  const [showAdd, setShowAdd] = useState(false);
  const [name, setName] = useState('');
  const [gender, setGender] = useState<Gender>('UNSPECIFIED');
  const [recRating, setRecRating] = useState('3.00');
  const [duprRating, setDuprRating] = useState('');
  const [notes, setNotes] = useState('');
  const [showSelfCheck, setShowSelfCheck] = useState(false);
  const [coHostEmail, setCoHostEmail] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  function openNew() {
    setEditing(null);
    setName('');
    setGender('UNSPECIFIED');
    setRecRating('3.00');
    setDuprRating('');
    setNotes('');
    setError(null);
    setShowAdd(true);
  }

  function openEdit(p: Player) {
    setEditing(p);
    setName(p.name);
    setGender(p.gender);
    setRecRating(p.recRating.toFixed(2));
    setDuprRating(p.duprRating != null ? p.duprRating.toFixed(3) : '');
    setNotes(p.notes ?? '');
    setError(null);
    setShowAdd(true);
  }

  /** Persists a new or edited player; preserves the existing `guest` flag when updating. */
  async function handleSavePlayer(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSaving(true);
    try {
      const payload = {
        name: name.trim(),
        gender,
        recRating: parseFloat(recRating),
        duprRating: duprRating.trim() ? parseFloat(duprRating) : null,
        guest: editing ? editing.guest : false,
        notes: notes.trim() || undefined,
      };
      if (editing) {
        await api.updatePlayer(club.id, editing.id, payload);
      } else {
        await api.createPlayer(club.id, payload);
      }
      setShowAdd(false);
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể lưu thành viên.');
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(playerId: number) {
    if (!confirm('Xóa thành viên này khỏi danh bạ CLB?')) return;
    try {
      await api.deletePlayer(club.id, playerId);
      await onRefresh();
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Không thể xóa.');
    }
  }

  /** Grants Co-host permissions by registered account email (available only to the club HOST). */
  async function handleAddCoHost(e: React.FormEvent) {
    e.preventDefault();
    if (!coHostEmail.trim()) return;
    setError(null);
    try {
      await api.addCoHost(club.id, coHostEmail.trim());
      setCoHostEmail('');
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể thêm đồng quản trị.');
    }
  }

  async function handleRemoveCoHost(userId: number) {
    try {
      await api.removeCoHost(club.id, userId);
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể gỡ đồng quản trị.');
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">Thành viên ({players.length})</h2>
          <p className="text-xs text-secondary">
            Quản lý trình Phong trào & DUPR
          </p>
        </div>

        <div className="flex items-center gap-2">
          <div className="inline-flex rounded-xl bg-elevated border border-subtle p-1">
            <button
              type="button"
              onClick={() => onRatingModeChange('REC')}
              className={`min-h-[38px] px-3 rounded-lg text-xs font-medium transition ${
                ratingMode === 'REC' ? 'bg-card text-primary border border-subtle' : 'text-secondary'
              }`}
            >
              Phong trào
            </button>
            <button
              type="button"
              onClick={() => onRatingModeChange('DUPR')}
              className={`min-h-[38px] px-3 rounded-lg text-xs font-medium transition ${
                ratingMode === 'DUPR' ? 'bg-card text-primary border border-subtle' : 'text-secondary'
              }`}
            >
              DUPR
            </button>
          </div>

          <button
            type="button"
            onClick={openNew}
            className="flex-1 sm:flex-none ps-btn-primary !min-h-[44px] flex items-center justify-center gap-1.5"
          >
            <Plus className="w-4 h-4" />
            <span>Thêm VĐV</span>
          </button>
        </div>
      </div>

      {players.length === 0 ? (
        <div className="ps-card p-8 text-center">
          <Group className="w-8 h-8 text-muted mx-auto mb-2" />
          <p className="text-sm font-medium">Chưa có thành viên nào</p>
          <p className="text-xs text-secondary mt-1">
            Thêm thành viên để bắt đầu tạo buổi.
          </p>
        </div>
      ) : (
        <div className="ps-card divide-y divide-subtle overflow-hidden">
          {players.map((p) => (
            <div key={p.id} className="flex items-center justify-between px-3 sm:px-4 py-3 gap-2 sm:gap-3">
              <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
                <PlayerAvatar name={p.name} />
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className="font-medium text-sm truncate">{p.name}</span>
                    {p.guest && (
                      <span className="px-2 py-0.5 rounded-md bg-status-playing-bg text-status-playing text-[11px] font-medium shrink-0">
                        Xé vé
                      </span>
                    )}
                  </div>
                  {p.notes && <p className="text-xs text-secondary truncate mt-0.5">{p.notes}</p>}
                </div>
              </div>

              <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
                <span className="px-2.5 py-1 rounded-lg bg-accent-soft border border-accent-border text-accent text-sm font-medium tabular-nums min-w-[52px] text-center">
                  {formatRating(p.recRating, p.duprRating, ratingMode)}
                </span>
                <button
                  type="button"
                  onClick={() => openEdit(p)}
                  aria-label={`Sửa ${p.name}`}
                  className="min-h-[42px] min-w-[42px] flex items-center justify-center rounded-xl text-secondary hover:bg-elevated active:scale-95 transition"
                >
                  <EditPencil className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => handleDelete(p.id)}
                  aria-label={`Xóa ${p.name}`}
                  className="min-h-[42px] min-w-[42px] flex items-center justify-center rounded-xl text-muted hover:text-status-danger hover:bg-status-danger-bg active:scale-95 transition"
                >
                  <Trash className="w-4 h-4" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Co-host management */}
      <div className="ps-card p-4 space-y-3">
        <div className="flex items-center gap-2">
          <Shield className="w-4 h-4 text-accent" />
          <h3 className="text-sm font-semibold">Quản trị CLB</h3>
        </div>
        <div className="space-y-2">
          {admins.map((a) => (
            <div
              key={a.userId}
              className="flex items-center justify-between gap-2 text-sm py-2.5 px-3 rounded-xl ps-subtle"
            >
              <div className="min-w-0 flex-1">
                <p className="font-medium truncate">{a.displayName}</p>
                <p className="text-xs text-secondary truncate">{a.email}</p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <span className="text-xs px-2 py-1 rounded-lg bg-card border border-subtle text-secondary">
                  {a.role === 'HOST' ? 'Chủ CLB' : 'Đồng quản trị'}
                </span>
                {club.myRole === 'HOST' && a.role === 'CO_HOST' && (
                  <button
                    type="button"
                    onClick={() => handleRemoveCoHost(a.userId)}
                    className="min-h-[36px] text-xs text-status-danger font-medium hover:underline px-2"
                  >
                    Gỡ
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>

        {club.myRole === 'HOST' && (
          <form onSubmit={handleAddCoHost} className="flex flex-col sm:flex-row gap-2 pt-1">
            <input
              type="email"
              inputMode="email"
              value={coHostEmail}
              onChange={(e) => setCoHostEmail(e.target.value)}
              placeholder="Email tài khoản đã đăng ký để cấp Co-host"
              className="ps-input w-full sm:flex-1"
            />
            <button
              type="submit"
              className="ps-btn-primary w-full sm:w-auto flex items-center justify-center gap-1.5 shrink-0"
            >
              <UserPlus className="w-4 h-4" />
              <span>Cấp quyền</span>
            </button>
          </form>
        )}
        {error && !showAdd && <p className="text-xs text-status-danger">{error}</p>}
      </div>

      {/* Add/Edit Modal (Bottom sheet on mobile) */}
      {showAdd &&
        createPortal(
          <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 p-0 sm:p-4">
            <form
              onSubmit={handleSavePlayer}
              className="animate-modal-pop w-full sm:max-w-md bg-card rounded-t-3xl sm:rounded-2xl p-5 modal-safe-bottom sm:pb-5 border-t sm:border border-subtle space-y-4 max-h-[92vh] overflow-y-auto"
            >
              <div className="w-10 h-1 rounded-full bg-border-strong mx-auto -mt-1 sm:hidden" />
              <h3 className="text-base font-semibold">
                {editing ? `Cập nhật: ${editing.name}` : 'Thêm thành viên CLB'}
              </h3>

              <div>
                <label className="block text-sm font-medium mb-1">Tên / Biệt danh</label>
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="VD: Hùng Forehand"
                  className="ps-input w-full"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-sm font-medium mb-1">Trình Phong trào</label>
                  <div className="flex gap-1.5">
                    <input
                      type="number"
                      inputMode="decimal"
                      step="0.05"
                      min="1.00"
                      max="8.00"
                      required
                      value={recRating}
                      onChange={(e) => setRecRating(e.target.value)}
                      className="ps-input w-full tabular-nums"
                    />
                    <button
                      type="button"
                      onClick={() => setShowSelfCheck(true)}
                      title="Tự chấm 5 kỹ thuật"
                      className="ps-btn-secondary !px-3.5 text-accent shrink-0 flex items-center justify-center"
                    >
                      <ControlSlider className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                <div>
                  <label className="block text-sm font-medium mb-1">DUPR (tùy chọn)</label>
                  <input
                    type="number"
                    inputMode="decimal"
                    step="0.001"
                    min="2.000"
                    max="8.000"
                    value={duprRating}
                    onChange={(e) => setDuprRating(e.target.value)}
                    placeholder="Để trống nếu chưa có"
                    className="ps-input w-full tabular-nums"
                  />
                </div>
              </div>

            <div>
              <label className="block text-sm font-medium mb-1">Giới tính</label>
              <select
                value={gender}
                onChange={(e) => setGender(e.target.value as Gender)}
                className="ps-input w-full"
              >
                <option value="UNSPECIFIED">Không chọn</option>
                <option value="MALE">Nam</option>
                <option value="FEMALE">Nữ</option>
              </select>
            </div>

            <div>
              <label className="block text-sm font-medium mb-1">Ghi chú (lối đánh / sở trường)</label>
              <input
                type="text"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="VD: Trái tay yếu, lên lưới tốt"
                className="ps-input w-full"
              />
            </div>

            {error && <p className="text-xs text-status-danger">{error}</p>}

            <div className="flex gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowAdd(false)}
                className="flex-1 ps-btn-secondary"
              >
                Hủy
              </button>
              <button type="submit" disabled={saving} className="flex-1 ps-btn-primary">
                {saving ? 'Đang lưu...' : 'Lưu thành viên'}
              </button>
            </div>
          </form>
        </div>,
          document.body
        )}

      {showSelfCheck && (
        <SkillSelfCheckModal
          onApply={(val) => {
            setRecRating(val.toFixed(2));
            setShowSelfCheck(false);
          }}
          onClose={() => setShowSelfCheck(false)}
        />
      )}
    </div>
  );
}
