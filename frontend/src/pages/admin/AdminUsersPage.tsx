import { useEffect, useState } from 'react';
import {
  CheckCircle,
  EditPencil,
  Lock,
  LogOut,
  Search,
  Shield,
  Xmark,
} from 'iconoir-react';
import { adminApi } from '../../api';
import { ConfirmActionModal } from '../../components/admin/ConfirmActionModal';
import {
  formatDateDDMMYYYY,
  formatSessionDateTime,
  type AdminUserDetailResponse,
  type AdminUserSummary,
  type AuthResponse,
  type PageResponse,
  type PlanTier,
  type SystemRole,
  type UserStatus,
} from '../../types';

interface Props {
  currentUser: AuthResponse;
}

/**
 * `/admin/users` — Paginated account management with 300ms debounced search, status/role/tier
 * filters, detail drawer, and RBAC-gated mutations (SUPPORT read-only, MODERATOR status/quota/
 * force-logout, SUPER_ADMIN role management with self-lockout protection).
 */
export function AdminUsersPage({ currentUser }: Props) {
  const canModerate =
    currentUser.systemRole === 'MODERATOR' || currentUser.systemRole === 'SUPER_ADMIN';
  const isSuperAdmin = currentUser.systemRole === 'SUPER_ADMIN';

  const [searchInput, setSearchInput] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<UserStatus | ''>('');
  const [roleFilter, setRoleFilter] = useState<SystemRole | ''>('');
  const [tierFilter, setTierFilter] = useState<PlanTier | ''>('');
  const [page, setPage] = useState(0);

  const [data, setData] = useState<PageResponse<AdminUserSummary> | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [detail, setDetail] = useState<AdminUserDetailResponse | null>(null);
  const [quotaModal, setQuotaModal] = useState<AdminUserSummary | null>(null);
  const [quotaMaxClubs, setQuotaMaxClubs] = useState('10');
  const [quotaTier, setQuotaTier] = useState<PlanTier>('FREE');

  const [roleModal, setRoleModal] = useState<{ user: AdminUserSummary; nextRole: SystemRole } | null>(null);
  const [statusModal, setStatusModal] = useState<AdminUserSummary | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const t = setTimeout(() => {
      setDebouncedSearch(searchInput);
      setPage(0);
    }, 300);
    return () => clearTimeout(t);
  }, [searchInput]);

  async function loadUsers() {
    setLoading(true);
    setError(null);
    try {
      const res = await adminApi.listUsers({
        page,
        size: 20,
        search: debouncedSearch,
        status: statusFilter,
        role: roleFilter,
        tier: tierFilter,
      });
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không tải được danh sách tài khoản.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadUsers();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page, debouncedSearch, statusFilter, roleFilter, tierFilter]);

  async function openDetail(id: number) {
    try {
      setDetail(await adminApi.getUserDetail(id));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không tải được chi tiết tài khoản.');
    }
  }

  async function handleConfirmStatus(reason: string) {
    if (!statusModal) return;
    const nextStatus: UserStatus = statusModal.status === 'ACTIVE' ? 'SUSPENDED' : 'ACTIVE';
    setBusy(true);
    setError(null);
    try {
      await adminApi.updateUserStatus(statusModal.id, nextStatus, reason);
      setStatusModal(null);
      setNotice(
        nextStatus === 'SUSPENDED'
          ? `Đã khóa tài khoản ${statusModal.email} và thu hồi toàn bộ phiên đăng nhập.`
          : `Đã mở khóa tài khoản ${statusModal.email}.`
      );
      await loadUsers();
      if (detail?.user.id === statusModal.id) await openDetail(statusModal.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể cập nhật trạng thái.');
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveQuota(e: React.FormEvent) {
    e.preventDefault();
    if (!quotaModal) return;
    setBusy(true);
    setError(null);
    try {
      await adminApi.updateUserQuota(
        quotaModal.id,
        Math.max(0, Math.min(200, parseInt(quotaMaxClubs, 10) || 10)),
        quotaTier
      );
      setNotice(`Đã cập nhật hạn mức CLB & gói tài khoản cho ${quotaModal.email}.`);
      setQuotaModal(null);
      await loadUsers();
      if (detail?.user.id === quotaModal.id) await openDetail(quotaModal.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể cập nhật hạn mức.');
    } finally {
      setBusy(false);
    }
  }

  async function handleConfirmRole(reason: string) {
    if (!roleModal) return;
    setBusy(true);
    setError(null);
    try {
      await adminApi.updateUserRole(roleModal.user.id, roleModal.nextRole, reason);
      setNotice(`Đã đổi vai trò của ${roleModal.user.email} sang ${roleModal.nextRole}.`);
      setRoleModal(null);
      await loadUsers();
      if (detail?.user.id === roleModal.user.id) await openDetail(roleModal.user.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể đổi vai trò hệ thống.');
    } finally {
      setBusy(false);
    }
  }

  async function handleForceLogout(u: AdminUserSummary) {
    if (!confirm(`Ép đăng xuất mọi thiết bị đang dùng tài khoản ${u.email}?`)) return;
    setBusy(true);
    setError(null);
    try {
      await adminApi.forceLogoutUser(u.id);
      setNotice(`Đã thu hồi toàn bộ phiên đăng nhập của ${u.email}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể ép đăng xuất.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="animate-stage-in space-y-5">
      <div>
        <h1 className="text-xl font-semibold">Quản lý Tài khoản & Phân quyền</h1>
        <p className="text-xs text-secondary mt-0.5">
          {data ? `${data.totalElements.toLocaleString('vi-VN')} tài khoản` : 'Đang tải...'}
        </p>
      </div>

      {/* Filters */}
      <div className="ps-card p-3.5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
        <div className="relative lg:col-span-2">
          <Search className="w-4 h-4 text-muted absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder="Tìm theo email hoặc tên hiển thị..."
            className="ps-input w-full !pl-9"
          />
        </div>
        <select
          value={statusFilter}
          onChange={(e) => {
            setStatusFilter(e.target.value as UserStatus | '');
            setPage(0);
          }}
          className="ps-input"
        >
          <option value="">Tất cả trạng thái</option>
          <option value="ACTIVE">Đang hoạt động</option>
          <option value="SUSPENDED">Đang bị khóa</option>
        </select>
        <select
          value={roleFilter}
          onChange={(e) => {
            setRoleFilter(e.target.value as SystemRole | '');
            setPage(0);
          }}
          className="ps-input"
        >
          <option value="">Tất cả vai trò</option>
          <option value="USER">USER</option>
          <option value="SUPPORT">SUPPORT</option>
          <option value="MODERATOR">MODERATOR</option>
          <option value="SUPER_ADMIN">SUPER_ADMIN</option>
        </select>
        <select
          value={tierFilter}
          onChange={(e) => {
            setTierFilter(e.target.value as PlanTier | '');
            setPage(0);
          }}
          className="ps-input"
        >
          <option value="">Tất cả gói</option>
          <option value="FREE">FREE</option>
          <option value="PRO">PRO</option>
          <option value="ENTERPRISE">ENTERPRISE</option>
        </select>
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

      {/* Table */}
      <div className="ps-card overflow-x-auto">
        {loading && !data ? (
          <p className="p-8 text-center text-sm text-secondary">Đang tải danh sách...</p>
        ) : !data || data.items.length === 0 ? (
          <p className="p-8 text-center text-sm text-secondary">Không tìm thấy tài khoản nào phù hợp.</p>
        ) : (
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-subtle bg-elevated/60 text-secondary">
                <th className="py-3 px-4 font-medium">Tài khoản</th>
                <th className="py-3 px-3 font-medium">Vai trò</th>
                <th className="py-3 px-3 font-medium">Trạng thái</th>
                <th className="py-3 px-3 font-medium text-center">CLB / Gói</th>
                <th className="py-3 px-3 font-medium">Ngày tạo</th>
                {canModerate && <th className="py-3 px-4 font-medium text-right">Thao tác</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-subtle">
              {data.items.map((u) => {
                const isSelf = u.id === currentUser.userId;
                return (
                  <tr key={u.id} className="hover:bg-elevated/40 transition">
                    <td className="py-3 px-4">
                      <button
                        type="button"
                        onClick={() => openDetail(u.id)}
                        className="text-left group"
                      >
                        <p className="font-medium text-sm text-primary group-hover:text-accent transition">
                          {u.displayName} {isSelf && <span className="text-[11px] text-muted">(Bạn)</span>}
                        </p>
                        <p className="text-secondary">{u.email}</p>
                      </button>
                    </td>
                    <td className="py-3 px-3">
                      <span
                        className={`px-2 py-0.5 rounded-md font-medium ${
                          u.systemRole === 'SUPER_ADMIN'
                            ? 'bg-accent-soft text-accent'
                            : u.systemRole === 'USER'
                            ? 'bg-elevated text-secondary'
                            : 'bg-status-queue-bg text-status-queue'
                        }`}
                      >
                        {u.systemRole}
                      </span>
                    </td>
                    <td className="py-3 px-3">
                      <span
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md font-medium ${
                          u.status === 'ACTIVE'
                            ? 'bg-status-available-bg text-status-available'
                            : 'bg-status-danger-bg text-status-danger'
                        }`}
                      >
                        {u.status === 'ACTIVE' ? 'Hoạt động' : 'Bị khóa'}
                      </span>
                    </td>
                    <td className="py-3 px-3 text-center tabular-nums">
                      <span className="font-medium">
                        {u.hostedClubCount}/{u.maxClubs}
                      </span>
                      <span className="ml-1.5 px-1.5 py-0.5 rounded bg-elevated text-[10px] text-secondary">
                        {u.planTier}
                      </span>
                    </td>
                    <td className="py-3 px-3 text-secondary tabular-nums">
                      {formatDateDDMMYYYY(u.createdAt)}
                    </td>
                    {canModerate && (
                      <td className="py-3 px-4">
                        <div className="flex items-center justify-end gap-1">
                          <button
                            type="button"
                            onClick={() => {
                              setQuotaModal(u);
                              setQuotaMaxClubs(String(u.maxClubs));
                              setQuotaTier(u.planTier);
                            }}
                            title="Sửa hạn mức CLB & gói"
                            className="min-h-[32px] px-2 rounded-lg border border-subtle bg-card hover:bg-elevated text-secondary hover:text-primary inline-flex items-center gap-1"
                          >
                            <EditPencil className="w-3.5 h-3.5" />
                            <span>Hạn mức</span>
                          </button>

                          {isSuperAdmin && !isSelf && (
                            <select
                              value={u.systemRole}
                              onChange={(e) =>
                                setRoleModal({ user: u, nextRole: e.target.value as SystemRole })
                              }
                              aria-label={`Đổi vai trò ${u.email}`}
                              className="min-h-[32px] px-2 rounded-lg border border-subtle bg-card text-xs"
                            >
                              <option value="USER">USER</option>
                              <option value="SUPPORT">SUPPORT</option>
                              <option value="MODERATOR">MODERATOR</option>
                              <option value="SUPER_ADMIN">SUPER_ADMIN</option>
                            </select>
                          )}

                          <button
                            type="button"
                            onClick={() => handleForceLogout(u)}
                            title="Ép đăng xuất mọi thiết bị"
                            className="min-h-[32px] min-w-[32px] rounded-lg border border-subtle bg-card hover:bg-elevated text-secondary hover:text-primary flex items-center justify-center"
                          >
                            <LogOut className="w-3.5 h-3.5" />
                          </button>

                          {!isSelf && (
                            <button
                              type="button"
                              onClick={() => setStatusModal(u)}
                              title={u.status === 'ACTIVE' ? 'Khóa tài khoản' : 'Mở khóa tài khoản'}
                              className={`min-h-[32px] min-w-[32px] rounded-lg border flex items-center justify-center ${
                                u.status === 'ACTIVE'
                                  ? 'border-status-danger/30 bg-status-danger-bg text-status-danger'
                                  : 'border-status-available/30 bg-status-available-bg text-status-available'
                              }`}
                            >
                              {u.status === 'ACTIVE' ? (
                                <Lock className="w-3.5 h-3.5" />
                              ) : (
                                <CheckCircle className="w-3.5 h-3.5" />
                              )}
                            </button>
                          )}
                        </div>
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      {/* Pagination */}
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

      {/* Detail Drawer */}
      {detail && (
        <div className="fixed inset-0 z-50 flex justify-end">
          <div className="fixed inset-0 bg-black/60" onClick={() => setDetail(null)} />
          <div className="relative z-10 w-full max-w-md bg-card border-l border-subtle h-full overflow-y-auto p-5 space-y-5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Shield className="w-4 h-4 text-accent" />
                <h3 className="text-base font-semibold">Chi tiết tài khoản</h3>
              </div>
              <button
                type="button"
                onClick={() => setDetail(null)}
                className="min-h-[36px] min-w-[36px] rounded-lg flex items-center justify-center hover:bg-elevated"
              >
                <Xmark className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 rounded-xl ps-subtle space-y-2 text-xs">
              <div className="flex justify-between">
                <span className="text-secondary">Tên hiển thị</span>
                <span className="font-medium">{detail.user.displayName}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-secondary">Email</span>
                <span>{detail.user.email}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-secondary">Vai trò / Gói</span>
                <span className="font-medium">
                  {detail.user.systemRole} · {detail.user.planTier}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-secondary">Hạn mức CLB</span>
                <span className="tabular-nums font-medium">
                  {detail.user.hostedClubCount}/{detail.user.maxClubs}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-secondary">Đăng nhập gần nhất</span>
                <span className="tabular-nums">{formatSessionDateTime(detail.user.lastLoginAt)}</span>
              </div>
              {detail.user.suspendedReason && (
                <div className="pt-2 border-t border-subtle text-status-danger">
                  Lý do khóa: {detail.user.suspendedReason}
                </div>
              )}
            </div>

            <div className="space-y-2">
              <p className="text-xs font-semibold">Danh sách CLB tham gia ({detail.clubs.length})</p>
              {detail.clubs.length === 0 ? (
                <p className="text-xs text-secondary">Chưa quản trị CLB nào.</p>
              ) : (
                <div className="space-y-1.5">
                  {detail.clubs.map((c) => (
                    <div
                      key={c.clubId}
                      className="p-3 rounded-xl ps-subtle flex items-center justify-between text-xs"
                    >
                      <span className="font-medium truncate">{c.clubName}</span>
                      <span className="px-2 py-0.5 rounded bg-card border border-subtle text-secondary shrink-0">
                        {c.role === 'HOST' ? 'Chủ CLB' : 'Co-host'}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Quota Modal */}
      {quotaModal && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 p-0 sm:p-4">
          <form
            onSubmit={handleSaveQuota}
            className="animate-modal-pop w-full max-w-sm rounded-t-2xl sm:rounded-2xl bg-card border border-subtle p-5 space-y-4"
          >
            <h3 className="text-base font-semibold">Sửa hạn mức: {quotaModal.displayName}</h3>
            <div>
              <label className="block text-xs text-secondary mb-1">Số CLB tối đa (0–200)</label>
              <input
                type="number"
                min={0}
                max={200}
                required
                value={quotaMaxClubs}
                onChange={(e) => setQuotaMaxClubs(e.target.value)}
                className="ps-input w-full tabular-nums"
              />
            </div>
            <div>
              <label className="block text-xs text-secondary mb-1">Gói tài khoản</label>
              <select
                value={quotaTier}
                onChange={(e) => setQuotaTier(e.target.value as PlanTier)}
                className="ps-input w-full"
              >
                <option value="FREE">FREE</option>
                <option value="PRO">PRO</option>
                <option value="ENTERPRISE">ENTERPRISE</option>
              </select>
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setQuotaModal(null)}
                className="flex-1 ps-btn-secondary"
              >
                Hủy
              </button>
              <button type="submit" disabled={busy} className="flex-1 ps-btn-primary">
                {busy ? 'Đang lưu...' : 'Lưu thay đổi'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Status Confirm Modal */}
      {statusModal && (
        <ConfirmActionModal
          title={
            statusModal.status === 'ACTIVE'
              ? `Khóa tài khoản ${statusModal.displayName}?`
              : `Mở khóa tài khoản ${statusModal.displayName}?`
          }
          description={
            statusModal.status === 'ACTIVE'
              ? `Tài khoản ${statusModal.email} sẽ bị thu hồi mọi phiên JWT ngay lập tức và không thể đăng nhập.`
              : `Tài khoản ${statusModal.email} sẽ được phép đăng nhập lại bình thường.`
          }
          confirmLabel={statusModal.status === 'ACTIVE' ? 'Khóa tài khoản' : 'Mở khóa'}
          danger={statusModal.status === 'ACTIVE'}
          showReasonInput={true}
          busy={busy}
          onConfirm={handleConfirmStatus}
          onCancel={() => setStatusModal(null)}
        />
      )}

      {/* Role Confirm Modal */}
      {roleModal && (
        <ConfirmActionModal
          title="Xác nhận đổi vai trò hệ thống"
          description={`Đổi quyền của ${roleModal.user.email} từ ${roleModal.user.systemRole} sang ${roleModal.nextRole}. Nếu hạ quyền, mọi phiên đăng nhập cũ sẽ bị thu hồi tức thì.`}
          confirmLabel="Xác nhận đổi quyền"
          danger={roleModal.nextRole === 'SUPER_ADMIN'}
          confirmKeyword={roleModal.nextRole === 'SUPER_ADMIN' ? roleModal.user.email : undefined}
          showReasonInput={true}
          busy={busy}
          onConfirm={handleConfirmRole}
          onCancel={() => setRoleModal(null)}
        />
      )}
    </div>
  );
}
