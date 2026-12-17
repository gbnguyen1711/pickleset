import { useEffect, useState } from 'react';
import { Download, Search } from 'iconoir-react';
import { adminApi } from '../../api';
import {
  formatSessionDateTime,
  type AdminAuditLogView,
  type PageResponse,
} from '../../types';

const ACTION_OPTIONS = [
  'UNAUTHORIZED_ADMIN_ACCESS',
  'USER_SUSPENDED',
  'USER_REACTIVATED',
  'USER_QUOTA_UPDATED',
  'USER_ROLE_CHANGED',
  'USER_FORCE_LOGOUT',
  'CLUB_OWNERSHIP_TRANSFERRED',
  'CLUB_DELETED',
  'SESSION_FORCE_CLOSED',
  'SETTING_UPDATED',
];

/**
 * `/admin/audit-logs` (`SUPER_ADMIN` only) — Immutable security & admin audit trail
 * with action/actor filtering, pagination, and UTF-8 BOM CSV export.
 */
export function AdminAuditLogsPage() {
  const [actionFilter, setActionFilter] = useState('');
  const [emailInput, setEmailInput] = useState('');
  const [debouncedEmail, setDebouncedEmail] = useState('');
  const [page, setPage] = useState(0);

  const [data, setData] = useState<PageResponse<AdminAuditLogView> | null>(null);
  const [expandedId, setExpandedId] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const t = setTimeout(() => {
      setDebouncedEmail(emailInput);
      setPage(0);
    }, 300);
    return () => clearTimeout(t);
  }, [emailInput]);

  async function loadLogs() {
    setLoading(true);
    setError(null);
    try {
      setData(
        await adminApi.listAuditLogs({
          page,
          size: 30,
          action: actionFilter,
          actorEmail: debouncedEmail,
        })
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không tải được nhật ký bảo mật.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadLogs();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page, actionFilter, debouncedEmail]);

  async function handleExport() {
    setExporting(true);
    setError(null);
    try {
      await adminApi.exportAuditLogsCsv({ action: actionFilter, actorEmail: debouncedEmail });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể xuất file CSV.');
    } finally {
      setExporting(false);
    }
  }

  return (
    <div className="animate-stage-in space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">Nhật ký Kiểm toán & Bảo mật</h1>
          <p className="text-xs text-secondary mt-0.5">
            Dữ liệu bất biến (Immutable) — ghi nhận mọi thao tác quản trị và cảnh báo truy cập trái phép
          </p>
        </div>
        <button
          type="button"
          disabled={exporting}
          onClick={handleExport}
          className="ps-btn-secondary !min-h-[38px] text-xs inline-flex items-center gap-1.5"
        >
          <Download className="w-3.5 h-3.5" />
          <span>{exporting ? 'Đang xuất...' : 'Xuất CSV'}</span>
        </button>
      </div>

      {/* Filters */}
      <div className="ps-card p-3.5 grid grid-cols-1 sm:grid-cols-2 gap-2.5">
        <div className="relative">
          <Search className="w-4 h-4 text-muted absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={emailInput}
            onChange={(e) => setEmailInput(e.target.value)}
            placeholder="Lọc theo email người thực hiện..."
            className="ps-input w-full !pl-9"
          />
        </div>
        <select
          value={actionFilter}
          onChange={(e) => {
            setActionFilter(e.target.value);
            setPage(0);
          }}
          className="ps-input"
        >
          <option value="">Tất cả hành động</option>
          {ACTION_OPTIONS.map((a) => (
            <option key={a} value={a}>
              {a}
            </option>
          ))}
        </select>
      </div>

      {error && (
        <div className="p-3 rounded-xl bg-status-danger-bg border border-status-danger/30 text-xs text-status-danger font-medium">
          {error}
        </div>
      )}

      {/* Logs list */}
      <div className="ps-card divide-y divide-subtle overflow-hidden">
        {loading && !data ? (
          <p className="p-8 text-center text-sm text-secondary">Đang tải nhật ký...</p>
        ) : !data || data.items.length === 0 ? (
          <p className="p-8 text-center text-sm text-secondary">Chưa có bản ghi nhật ký nào.</p>
        ) : (
          data.items.map((log) => {
            const isAlert = log.action === 'UNAUTHORIZED_ADMIN_ACCESS';
            const isOpen = expandedId === log.id;
            return (
              <div key={log.id} className="p-3.5 space-y-2 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2 min-w-0">
                    <span
                      className={`px-2 py-0.5 rounded-md font-medium ${
                        isAlert
                          ? 'bg-status-danger-bg text-status-danger'
                          : 'bg-accent-soft text-accent'
                      }`}
                    >
                      {log.action}
                    </span>
                    <span className="font-medium text-primary">
                      {log.actorEmail ?? 'Ẩn danh'}
                    </span>
                    <span className="text-secondary">({log.actorRole})</span>
                    {log.targetId && (
                      <span className="text-secondary tabular-nums">
                        → {log.targetType}:{log.targetId}
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-2 text-secondary tabular-nums shrink-0">
                    {log.ipAddress && <span>{log.ipAddress}</span>}
                    <span>{formatSessionDateTime(log.createdAt)}</span>
                  </div>
                </div>

                {(log.reason || log.changesJson) && (
                  <div className="flex flex-wrap items-center justify-between gap-2 text-secondary">
                    <span className="truncate">{log.reason ?? 'Có dữ liệu thay đổi'}</span>
                    {log.changesJson && (
                      <button
                        type="button"
                        onClick={() => setExpandedId(isOpen ? null : log.id)}
                        className="text-accent hover:underline shrink-0"
                      >
                        {isOpen ? 'Ẩn chi tiết' : 'Xem before/after'}
                      </button>
                    )}
                  </div>
                )}

                {isOpen && log.changesJson && (
                  <pre className="p-3 rounded-xl bg-main border border-subtle text-[11px] overflow-x-auto text-secondary">
                    {log.changesJson}
                  </pre>
                )}
              </div>
            );
          })
        )}
      </div>

      {data && data.totalPages > 1 && (
        <div className="flex items-center justify-between text-xs text-secondary">
          <span className="tabular-nums">
            Trang {data.page + 1} / {data.totalPages} ({data.totalElements} bản ghi)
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
    </div>
  );
}
