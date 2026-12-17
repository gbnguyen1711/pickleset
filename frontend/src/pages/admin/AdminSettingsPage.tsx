import { useEffect, useState } from 'react';
import { Settings } from 'iconoir-react';
import { adminApi } from '../../api';
import { ConfirmActionModal } from '../../components/admin/ConfirmActionModal';
import type { AuthResponse, SystemSettingsResponse } from '../../types';

interface Props {
  currentUser: AuthResponse;
}

/**
 * `/admin/settings` — Dynamic system settings, feature flags, global announcement banner,
 * and maintenance mode toggle (read-only for SUPPORT/MODERATOR, editable for SUPER_ADMIN only).
 */
export function AdminSettingsPage({ currentUser }: Props) {
  const isSuperAdmin = currentUser.systemRole === 'SUPER_ADMIN';

  const [form, setForm] = useState<SystemSettingsResponse | null>(null);
  const [initialMaintenance, setInitialMaintenance] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [showMaintConfirm, setShowMaintConfirm] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    adminApi
      .getSettings()
      .then((res) => {
        setForm(res);
        setInitialMaintenance(res.maintenanceMode);
      })
      .catch((err) => setError(err instanceof Error ? err.message : 'Không tải được cấu hình.'))
      .finally(() => setLoading(false));
  }, []);

  async function persistSettings() {
    if (!form) return;
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const updated = await adminApi.updateSettings(form);
      setForm(updated);
      setInitialMaintenance(updated.maintenanceMode);
      setShowMaintConfirm(false);
      setNotice('Đã lưu cấu hình hệ thống thành công.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể lưu cấu hình.');
    } finally {
      setSaving(false);
    }
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!form || !isSuperAdmin) return;
    // Require 2-step confirmation when turning ON maintenance mode
    if (form.maintenanceMode && !initialMaintenance) {
      setShowMaintConfirm(true);
      return;
    }
    persistSettings();
  }

  if (loading || !form) {
    return <p className="text-sm text-secondary py-8 text-center">Đang tải cấu hình hệ thống...</p>;
  }

  return (
    <div className="animate-stage-in space-y-5 max-w-2xl">
      <div>
        <h1 className="text-xl font-semibold">Cấu hình Hệ thống & Feature Flags</h1>
        <p className="text-xs text-secondary mt-0.5">
          {isSuperAdmin
            ? 'Thay đổi có hiệu lực ngay lập tức và được ghi vào Nhật ký bảo mật'
            : 'Chế độ chỉ xem — chỉ SUPER_ADMIN mới có quyền thay đổi cấu hình hệ thống'}
        </p>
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

      <form onSubmit={handleSubmit} className="space-y-4">
        {/* General Quota */}
        <div className="ps-card p-5 space-y-3">
          <div className="flex items-center gap-2">
            <Settings className="w-4 h-4 text-accent" />
            <h2 className="text-sm font-semibold">Hạn mức mặc định</h2>
          </div>
          <div>
            <label className="block text-xs text-secondary mb-1">
              Số CLB tối đa mặc định cho tài khoản mới (1–100)
            </label>
            <input
              type="number"
              min={1}
              max={100}
              disabled={!isSuperAdmin}
              value={form.defaultMaxClubs}
              onChange={(e) =>
                setForm({
                  ...form,
                  defaultMaxClubs: Math.max(1, Math.min(100, parseInt(e.target.value, 10) || 10)),
                })
              }
              className="ps-input w-36 tabular-nums disabled:opacity-60"
            />
          </div>
        </div>

        {/* Feature Flags */}
        <div className="ps-card p-5 space-y-3.5">
          <h2 className="text-sm font-semibold">Feature Flags</h2>

          {(
            [
              {
                key: 'enableRegistration',
                title: 'Cho phép đăng ký tài khoản mới',
                desc: 'Tắt khi cần tạm khóa mở tài khoản mới trên toàn hệ thống',
              },
              {
                key: 'enableDuprRating',
                title: 'Bật tính năng đo trình DUPR',
                desc: 'Hiển thị tùy chọn quy đổi DUPR ước lượng ở màn hình Đo trình',
              },
              {
                key: 'maintenanceMode',
                title: 'Chế độ Bảo trì (Maintenance Mode)',
                desc: 'Chặn người chơi thường bằng màn hình bảo trì (HTTP 503); Admin vẫn truy cập bình thường',
              },
            ] as const
          ).map(({ key, title, desc }) => (
            <label
              key={key}
              className="flex items-start justify-between gap-4 p-3 rounded-xl ps-subtle cursor-pointer"
            >
              <div className="min-w-0">
                <p className="text-xs font-medium">{title}</p>
                <p className="text-[11px] text-secondary mt-0.5">{desc}</p>
              </div>
              <input
                type="checkbox"
                disabled={!isSuperAdmin}
                checked={form[key]}
                onChange={(e) => setForm({ ...form, [key]: e.target.checked })}
                style={{ accentColor: 'var(--accent-primary)' }}
                className="w-4 h-4 mt-0.5 shrink-0"
              />
            </label>
          ))}
        </div>

        {/* Global Announcement */}
        <div className="ps-card p-5 space-y-3.5">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold">Thông báo toàn hệ thống (Global Banner)</h2>
            <label className="inline-flex items-center gap-2 text-xs text-secondary cursor-pointer">
              <input
                type="checkbox"
                disabled={!isSuperAdmin}
                checked={form.globalAnnouncement.enabled}
                onChange={(e) =>
                  setForm({
                    ...form,
                    globalAnnouncement: { ...form.globalAnnouncement, enabled: e.target.checked },
                  })
                }
                style={{ accentColor: 'var(--accent-primary)' }}
                className="w-4 h-4"
              />
              <span>Hiển thị banner</span>
            </label>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-[140px,1fr] gap-2.5">
            <select
              disabled={!isSuperAdmin}
              value={form.globalAnnouncement.type}
              onChange={(e) =>
                setForm({
                  ...form,
                  globalAnnouncement: {
                    ...form.globalAnnouncement,
                    type: e.target.value as 'info' | 'warning' | 'danger',
                  },
                })
              }
              className="ps-input disabled:opacity-60"
            >
              <option value="info">Thông tin</option>
              <option value="warning">Cảnh báo</option>
              <option value="danger">Khẩn cấp</option>
            </select>
            <input
              type="text"
              maxLength={240}
              disabled={!isSuperAdmin}
              value={form.globalAnnouncement.message}
              onChange={(e) =>
                setForm({
                  ...form,
                  globalAnnouncement: { ...form.globalAnnouncement, message: e.target.value },
                })
              }
              placeholder="VD: Hệ thống bảo trì lúc 02:00 sáng Chủ nhật..."
              className="ps-input w-full disabled:opacity-60"
            />
          </div>
        </div>

        {isSuperAdmin && (
          <button type="submit" disabled={saving} className="ps-btn-primary">
            {saving ? 'Đang lưu cấu hình...' : 'Lưu cấu hình hệ thống'}
          </button>
        )}
      </form>

      {showMaintConfirm && (
        <ConfirmActionModal
          title="Bật Chế độ Bảo trì toàn hệ thống?"
          description="Khi bật, toàn bộ người chơi và Chủ CLB sẽ thấy màn hình bảo trì và không thể thao tác cho đến khi bạn tắt lại. Chỉ tài khoản Admin mới có thể truy cập."
          confirmLabel="Bật chế độ bảo trì"
          danger={true}
          confirmKeyword="BAO TRI"
          busy={saving}
          onConfirm={() => persistSettings()}
          onCancel={() => setShowMaintConfirm(false)}
        />
      )}
    </div>
  );
}
