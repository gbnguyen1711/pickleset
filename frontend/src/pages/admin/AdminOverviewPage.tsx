import { useEffect, useState } from 'react';
import { CheckCircle, Community, Group, Play, Refresh, StatsUpSquare, WarningTriangle } from 'iconoir-react';
import { adminApi } from '../../api';
import type { AdminOverviewResponse } from '../../types';

function formatUptime(totalSec: number): string {
  const days = Math.floor(totalSec / 86400);
  const hours = Math.floor((totalSec % 86400) / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  if (days > 0) return `${days}d ${hours}h ${mins}m`;
  if (hours > 0) return `${hours}h ${mins}m`;
  return `${mins}m ${totalSec % 60}s`;
}

/**
 * `/admin` Overview dashboard showing real DB KPIs, a pure-SVG 14-day growth chart,
 * and live DB/JVM health badges. Zero mock data.
 */
export function AdminOverviewPage() {
  const [data, setData] = useState<AdminOverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  async function load() {
    setLoading(true);
    setError(null);
    try {
      setData(await adminApi.getOverview());
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không tải được dữ liệu tổng quan.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
  }, []);

  if (loading && !data) {
    return <p className="text-sm text-secondary py-8 text-center">Đang tải tổng quan hệ thống...</p>;
  }

  if (error || !data) {
    return (
      <div className="ps-card p-6 text-center space-y-3">
        <p className="text-sm text-status-danger">{error ?? 'Không có dữ liệu.'}</p>
        <button type="button" onClick={load} className="ps-btn-secondary">
          Thử lại
        </button>
      </div>
    );
  }

  const maxVal = Math.max(
    1,
    ...data.growth14Days.map((p) => Math.max(p.newUsers, p.newSessions))
  );
  const dbOk = data.health.databaseStatus === 'OK';

  return (
    <div className="animate-stage-in space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">Tổng quan hệ thống</h1>
          <p className="text-xs text-secondary mt-0.5">
            Số liệu thực tế từ cơ sở dữ liệu PickleSet và trạng thái máy chủ
          </p>
        </div>
        <button
          type="button"
          onClick={load}
          disabled={loading}
          className="ps-btn-secondary !min-h-[38px] text-xs inline-flex items-center gap-1.5"
        >
          <Refresh className="w-3.5 h-3.5" />
          <span>Làm mới</span>
        </button>
      </div>

      {/* 4 KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3.5">
        <div className="ps-card p-4 space-y-2">
          <div className="flex items-center justify-between text-secondary">
            <span className="text-xs">Tổng tài khoản</span>
            <Group className="w-4 h-4 text-accent" />
          </div>
          <p className="text-2xl font-semibold tabular-nums">{data.totalUsers.toLocaleString('vi-VN')}</p>
          <p className="text-xs text-status-available tabular-nums">
            +{data.newUsersLast7Days} mới trong 7 ngày
          </p>
        </div>

        <div className="ps-card p-4 space-y-2">
          <div className="flex items-center justify-between text-secondary">
            <span className="text-xs">Tổng Câu lạc bộ</span>
            <Community className="w-4 h-4 text-accent" />
          </div>
          <p className="text-2xl font-semibold tabular-nums">{data.totalClubs.toLocaleString('vi-VN')}</p>
          <p className="text-xs text-secondary">Đang hoạt động trên nền tảng</p>
        </div>

        <div className="ps-card p-4 space-y-2">
          <div className="flex items-center justify-between text-secondary">
            <span className="text-xs">Buổi đánh & Trận xong</span>
            <StatsUpSquare className="w-4 h-4 text-accent" />
          </div>
          <p className="text-2xl font-semibold tabular-nums">
            {data.totalSessions.toLocaleString('vi-VN')}
          </p>
          <p className="text-xs text-secondary tabular-nums">
            {data.completedMatches.toLocaleString('vi-VN')} trận đã hoàn thành
          </p>
        </div>

        <div className="ps-card p-4 space-y-2 border-l-[3px] border-l-status-playing">
          <div className="flex items-center justify-between text-secondary">
            <span className="text-xs">Buổi đang đánh Live</span>
            <Play className="w-4 h-4 text-status-playing" />
          </div>
          <p className="text-2xl font-semibold tabular-nums text-status-playing">
            {data.liveSessions.toLocaleString('vi-VN')}
          </p>
          <p className="text-xs text-secondary">Trạng thái LIVE hiện tại</p>
        </div>
      </div>

      {/* 14-day Growth Chart (Pure SVG/CSS) */}
      <div className="ps-card p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold">Tăng trưởng 14 ngày gần nhất</h2>
            <p className="text-xs text-secondary">Tài khoản đăng ký mới và buổi đánh được tạo mỗi ngày</p>
          </div>
          <div className="flex items-center gap-4 text-xs">
            <span className="inline-flex items-center gap-1.5 text-secondary">
              <span className="w-2.5 h-2.5 rounded-sm bg-accent" />
              User mới
            </span>
            <span className="inline-flex items-center gap-1.5 text-secondary">
              <span className="w-2.5 h-2.5 rounded-sm bg-status-playing" />
              Buổi đánh mới
            </span>
          </div>
        </div>

        <div className="w-full overflow-x-auto">
          <svg viewBox="0 0 700 200" className="w-full min-w-[520px] h-48">
            {/* Horizontal reference lines */}
            {[0, 0.5, 1].map((ratio) => {
              const y = 165 - ratio * 135;
              return (
                <g key={ratio}>
                  <line
                    x1="32"
                    y1={y}
                    x2="690"
                    y2={y}
                    stroke="var(--border-subtle)"
                    strokeWidth="1"
                  />
                  <text
                    x="26"
                    y={y + 4}
                    textAnchor="end"
                    fill="var(--text-muted)"
                    fontSize="10"
                  >
                    {Math.round(maxVal * ratio)}
                  </text>
                </g>
              );
            })}

            {data.growth14Days.map((pt, idx) => {
              const slotW = (690 - 40) / 14;
              const baseX = 40 + idx * slotW;
              const uH = (pt.newUsers / maxVal) * 135;
              const sH = (pt.newSessions / maxVal) * 135;
              const label = pt.date.slice(5).split('-').reverse().join('/');
              return (
                <g key={pt.date}>
                  <rect
                    x={baseX + 6}
                    y={165 - uH}
                    width={12}
                    height={Math.max(2, uH)}
                    rx={3}
                    fill="var(--accent-primary)"
                  >
                    <title>{`${label}: ${pt.newUsers} user mới`}</title>
                  </rect>
                  <rect
                    x={baseX + 21}
                    y={165 - sH}
                    width={12}
                    height={Math.max(2, sH)}
                    rx={3}
                    fill="var(--status-playing)"
                  >
                    <title>{`${label}: ${pt.newSessions} buổi đánh mới`}</title>
                  </rect>
                  {idx % 2 === 0 && (
                    <text
                      x={baseX + 19}
                      y={186}
                      textAnchor="middle"
                      fill="var(--text-secondary)"
                      fontSize="10"
                    >
                      {label}
                    </text>
                  )}
                </g>
              );
            })}
          </svg>
        </div>
      </div>

      {/* System Health */}
      <div className="ps-card p-5 space-y-3">
        <h2 className="text-sm font-semibold">Sức khỏe hệ thống</h2>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
          <div className="p-3 rounded-xl ps-subtle flex items-center justify-between">
            <span className="text-secondary">Cơ sở dữ liệu</span>
            <span
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md font-medium ${
                dbOk
                  ? 'bg-status-available-bg text-status-available'
                  : 'bg-status-danger-bg text-status-danger'
              }`}
            >
              {dbOk ? <CheckCircle className="w-3.5 h-3.5" /> : <WarningTriangle className="w-3.5 h-3.5" />}
              {data.health.databaseStatus}
            </span>
          </div>

          <div className="p-3 rounded-xl ps-subtle flex items-center justify-between">
            <span className="text-secondary">Uptime Server</span>
            <span className="font-medium tabular-nums">{formatUptime(data.health.uptimeSeconds)}</span>
          </div>

          <div className="p-3 rounded-xl ps-subtle flex items-center justify-between">
            <span className="text-secondary">Bộ nhớ JVM</span>
            <span className="font-medium tabular-nums">
              {data.health.memoryUsedMb} / {data.health.memoryMaxMb} MB
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
