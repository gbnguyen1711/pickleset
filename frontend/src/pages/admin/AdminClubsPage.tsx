import { useEffect, useState } from 'react';
import { Community, Search, Trash, TriangleFlag, UserPlus, Xmark } from 'iconoir-react';
import { adminApi } from '../../api';
import { ConfirmActionModal } from '../../components/admin/ConfirmActionModal';
import {
  formatDateDDMMYYYY,
  formatSessionDateTime,
  type AdminClubDetailResponse,
  type AdminClubSummary,
  type AuthResponse,
  type PageResponse,
} from '../../types';

interface Props {
  currentUser: AuthResponse;
}

/**
 * `/admin/clubs` — Paginated club directory with read-only inspection drawer,
 * LIVE session force-close, club ownership transfer, and 2-step keyword-confirmed deletion.
 */
export function AdminClubsPage({ currentUser }: Props) {
  const canModerate =
    currentUser.systemRole === 'MODERATOR' || currentUser.systemRole === 'SUPER_ADMIN';

  const [searchInput, setSearchInput] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [page, setPage] = useState(0);

  const [data, setData] = useState<PageResponse<AdminClubSummary> | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [detail, setDetail] = useState<AdminClubDetailResponse | null>(null);
  const [transferModal, setTransferModal] = useState<AdminClubSummary | null>(null);
  const [newOwnerEmail, setNewOwnerEmail] = useState('');
  const [transferReason, setTransferReason] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<AdminClubSummary | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const t = setTimeout(() => {
      setDebouncedSearch(searchInput);
      setPage(0);
    }, 300);
    return () => clearTimeout(t);
  }, [searchInput]);

  async function loadClubs() {
    setLoading(true);
    setError(null);
    try {
      setData(await adminApi.listClubs({ page, size: 20, search: debouncedSearch }));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không tải được danh sách CLB.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadClubs();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page, debouncedSearch]);

  async function openDetail(id: number) {
    try {
      setDetail(await adminApi.getClubDetail(id));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không tải được chi tiết CLB.');
    }
  }

  async function handleTransferOwner(e: React.FormEvent) {
    e.preventDefault();
    if (!transferModal || !newOwnerEmail.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const updated = await adminApi.transferClubOwner(
        transferModal.id,
        newOwnerEmail.trim(),
        transferReason.trim()
      );
      setNotice(`Đã chuyển quyền Chủ CLB "${transferModal.name}" sang ${newOwnerEmail.trim()}.`);
      setTransferModal(null);
      setNewOwnerEmail('');
      setTransferReason('');
      await loadClubs();
      if (detail?.club.id === updated.club.id) setDetail(updated);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể chuyển quyền Chủ CLB.');
    } finally {
      setBusy(false);
    }
  }

  async function handleForceClose(sessionId: number, title: string) {
    if (!confirm(`Đóng cưỡng bức buổi "${title}" sang trạng thái Đã kết thúc?`)) return;
    setBusy(true);
    setError(null);
    try {
      await adminApi.forceCloseSession(sessionId);
      setNotice(`Đã đóng buổi "${title}".`);
      await loadClubs();
      if (detail) await openDetail(detail.club.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể đóng buổi đánh.');
    } finally {
      setBusy(false);
    }
  }

  async function handleDeleteClub() {
    if (!deleteTarget) return;
    setBusy(true);
    setError(null);
    try {
      await adminApi.deleteClub(deleteTarget.id);
      setNotice(`Đã xóa vĩnh viễn CLB "${deleteTarget.name}".`);
      if (detail?.club.id === deleteTarget.id) setDetail(null);
      setDeleteTarget(null);
      await loadClubs();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể xóa CLB.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="animate-stage-in space-y-5">
      <div>
        <h1 className="text-xl font-semibold">Quản lý CLB & Buổi đánh</h1>
        <p className="text-xs text-secondary mt-0.5">
          {data ? `${data.totalElements.toLocaleString('vi-VN')} câu lạc bộ` : 'Đang tải...'}
        </p>
      </div>

      <div className="ps-card p-3.5">
        <div className="relative max-w-md">
          <Search className="w-4 h-4 text-muted absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder="Tìm theo tên CLB, slug hoặc email Chủ CLB..."
            className="ps-input w-full !pl-9"
          />
        </div>
      </div>

      {notice && (
        <div className="p-3 rounded-xl bg-status-available-bg border border-status-available/30 text-xs text-status-available font-medium">
          {notice}
        </div>
      )}
      {error && (
        <div className="p-3 rounded-xl bg-status-danger-bg border border-status-danger/30 text-xs text-status-danger font-medium">
          {error}
        </div>
      )}

      <div className="ps-card overflow-x-auto">
        {loading && !data ? (
          <p className="p-8 text-center text-sm text-secondary">Đang tải danh sách CLB...</p>
        ) : !data || data.items.length === 0 ? (
          <p className="p-8 text-center text-sm text-secondary">Chưa có Câu lạc bộ nào.</p>
        ) : (
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-subtle bg-elevated/60 text-secondary">
                <th className="py-3 px-4 font-medium">Câu lạc bộ</th>
                <th className="py-3 px-3 font-medium">Chủ CLB</th>
                <th className="py-3 px-3 font-medium text-center">VĐV</th>
                <th className="py-3 px-3 font-medium text-center">Buổi đánh</th>
                <th className="py-3 px-3 font-medium">Trạng thái</th>
                <th className="py-3 px-3 font-medium">Ngày tạo</th>
                {canModerate && <th className="py-3 px-4 font-medium text-right">Thao tác</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-subtle">
              {data.items.map((c) => (
                <tr key={c.id} className="hover:bg-elevated/40 transition">
                  <td className="py-3 px-4">
                    <button
                      type="button"
                      onClick={() => openDetail(c.id)}
                      className="text-left group"
                    >
                      <p className="font-medium text-sm text-primary group-hover:text-accent transition">
                        {c.name}
                      </p>
                      <p className="text-secondary">/{c.publicSlug}</p>
                    </button>
                  </td>
                  <td className="py-3 px-3">
                    <p className="font-medium">{c.ownerName}</p>
                    <p className="text-secondary">{c.ownerEmail}</p>
                  </td>
                  <td className="py-3 px-3 text-center tabular-nums font-medium">{c.playerCount}</td>
                  <td className="py-3 px-3 text-center tabular-nums font-medium">{c.sessionCount}</td>
                  <td className="py-3 px-3">
                    {c.hasLiveSession ? (
                      <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-status-playing-bg text-status-playing font-medium">
                        <span className="w-1.5 h-1.5 rounded-full bg-status-playing animate-live-dot" />
                        Đang Live
                      </span>
                    ) : (
                      <span className="px-2 py-0.5 rounded-md bg-elevated text-secondary">Nghỉ</span>
                    )}
                  </td>
                  <td className="py-3 px-3 text-secondary tabular-nums">
                    {formatDateDDMMYYYY(c.createdAt)}
                  </td>
                  {canModerate && (
                    <td className="py-3 px-4">
                      <div className="flex items-center justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            setTransferModal(c);
                            setNewOwnerEmail('');
                            setTransferReason('');
                          }}
                          className="min-h-[32px] px-2.5 rounded-lg border border-subtle bg-card hover:bg-elevated text-secondary hover:text-primary inline-flex items-center gap-1"
                        >
                          <UserPlus className="w-3.5 h-3.5" />
                          <span>Chuyển chủ</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setDeleteTarget(c)}
                          aria-label={`Xóa ${c.name}`}
                          className="min-h-[32px] min-w-[32px] rounded-lg border border-status-danger/30 bg-status-danger-bg text-status-danger flex items-center justify-center"
                        >
                          <Trash className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {data && data.totalPages > 1 && (
        <div className="flex items-center justify-between text-xs text-secondary">
          <span className="tabular-nums">
            Trang {data.page + 1} / {data.totalPages}
          </span>
          <div className="flex gap-2">
            <button
              type="button"
              disabled={page <= 0}
              onClick={() => setPage((p) => Math.max(0, p - 1))}
              className="ps-btn-secondary !min-h-[34px] text-xs"
            >
              Trước
            </button>
            <button
              type="button"
              disabled={page + 1 >= data.totalPages}
              onClick={() => setPage((p) => p + 1)}
              className="ps-btn-secondary !min-h-[34px] text-xs"
            >
              Sau
            </button>
          </div>
        </div>
      )}

      {/* Club Detail Drawer */}
      {detail && (
        <div className="fixed inset-0 z-50 flex justify-end">
          <div className="fixed inset-0 bg-black/60" onClick={() => setDetail(null)} />
          <div className="relative z-10 w-full max-w-lg bg-card border-l border-subtle h-full overflow-y-auto p-5 space-y-5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 min-w-0">
                <Community className="w-4 h-4 text-accent shrink-0" />
                <h3 className="text-base font-semibold truncate">{detail.club.name}</h3>
              </div>
              <button
                type="button"
                onClick={() => setDetail(null)}
                className="min-h-[36px] min-w-[36px] rounded-lg flex items-center justify-center hover:bg-elevated"
              >
                <Xmark className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-2">
              <p className="text-xs font-semibold">Ban quản trị CLB ({detail.admins.length})</p>
              <div className="space-y-1.5">
                {detail.admins.map((a) => (
                  <div
                    key={a.userId}
                    className="p-2.5 rounded-xl ps-subtle flex items-center justify-between text-xs"
                  >
                    <div className="min-w-0">
                      <p className="font-medium truncate">{a.displayName}</p>
                      <p className="text-secondary truncate">{a.email}</p>
                    </div>
                    <span className="px-2 py-0.5 rounded bg-card border border-subtle text-secondary shrink-0">
                      {a.role === 'HOST' ? 'Chủ CLB' : 'Co-host'}
                    </span>
                  </div>
                ))}
              </div>
            </div>

            <div className="space-y-2">
              <p className="text-xs font-semibold">
                10 buổi đánh gần nhất ({detail.recentSessions.length})
              </p>
              {detail.recentSessions.length === 0 ? (
                <p className="text-xs text-secondary">Chưa có buổi đánh nào.</p>
              ) : (
                <div className="space-y-2">
                  {detail.recentSessions.map((s) => (
                    <div
                      key={s.id}
                      className="p-3 rounded-xl ps-subtle flex items-center justify-between gap-2 text-xs"
                    >
                      <div className="min-w-0">
                        <p className="font-medium truncate">{s.title}</p>
                        <p className="text-secondary tabular-nums mt-0.5">
                          {formatSessionDateTime(s.createdAt)} ·{' '}
                          {(s.durationMinutes / 60).toFixed(1).replace('.0', '')}h
                        </p>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <span
                          className={`px-2 py-0.5 rounded-md font-medium ${
                            s.status === 'LIVE'
                              ? 'bg-status-playing-bg text-status-playing'
                              : s.status === 'DRAFT'
                              ? 'bg-status-queue-bg text-status-queue'
                              : 'bg-status-full-bg text-status-full'
                          }`}
                        >
                          {s.status}
                        </span>
                        {canModerate && s.status !== 'ENDED' && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => handleForceClose(s.id, s.title)}
                            className="min-h-[30px] px-2 rounded-lg bg-status-playing-bg border border-status-playing/30 text-status-playing font-medium inline-flex items-center gap-1"
                          >
                            <TriangleFlag className="w-3 h-3" />
                            <span>Đóng</span>
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Transfer Owner Modal */}
      {transferModal && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 p-0 sm:p-4">
          <form
            onSubmit={handleTransferOwner}
            className="animate-modal-pop w-full max-w-md rounded-t-2xl sm:rounded-2xl bg-card border border-subtle p-5 space-y-4"
          >
            <h3 className="text-base font-semibold">Chuyển Chủ CLB: {transferModal.name}</h3>
            <p className="text-xs text-secondary">
              Chủ cũ ({transferModal.ownerEmail}) sẽ tự động chuyển xuống vai trò Đồng quản trị (Co-host).
            </p>
            <div>
              <label className="block text-xs text-secondary mb-1">Email Chủ CLB mới</label>
              <input
                type="email"
                required
                value={newOwnerEmail}
                onChange={(e) => setNewOwnerEmail(e.target.value)}
                placeholder="email_chu_moi@domain.com"
                className="ps-input w-full"
              />
            </div>
            <div>
              <label className="block text-xs text-secondary mb-1">Lý do (tùy chọn)</label>
              <input
                type="text"
                maxLength={240}
                value={transferReason}
                onChange={(e) => setTransferReason(e.target.value)}
                placeholder="VD: Chủ cũ chuyển giao quản lý CLB"
                className="ps-input w-full"
              />
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setTransferModal(null)}
                className="flex-1 ps-btn-secondary"
              >
                Hủy
              </button>
              <button type="submit" disabled={busy} className="flex-1 ps-btn-primary">
                {busy ? 'Đang chuyển...' : 'Xác nhận chuyển'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Delete Club Confirm Modal (requires typing exact club name) */}
      {deleteTarget && (
        <ConfirmActionModal
          title={`Xóa vĩnh viễn CLB "${deleteTarget.name}"?`}
          description="Toàn bộ danh bạ VĐV, lịch sử buổi đánh và tỷ số của CLB này sẽ bị xóa vĩnh viễn và không thể khôi phục."
          confirmLabel="Xóa CLB"
          danger={true}
          confirmKeyword={deleteTarget.name}
          busy={busy}
          onConfirm={handleDeleteClub}
          onCancel={() => setDeleteTarget(null)}
        />
      )}
    </div>
  );
}
