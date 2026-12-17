import { useEffect, useState } from 'react';
import { Refresh, Trophy } from 'iconoir-react';
import { adminApi } from '../../api';
import type { RatingAnalyticsResponse } from '../../types';

/**
 * `/admin/ratings` — Live player rating distribution across 5 skill brackets
 * plus top 20 highest-rated players across all clubs.
 */
export function AdminRatingsPage() {
  const [data, setData] = useState<RatingAnalyticsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  async function load() {
    setLoading(true);
    setError(null);
    try {
      setData(await adminApi.getRatingAnalytics());
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không tải được thống kê trình độ.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
  }, []);

  if (loading && !data) {
    return <p className="text-sm text-secondary py-8 text-center">Đang tải thống kê đo trình...</p>;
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

  const maxBucket = Math.max(1, ...data.distribution.map((b) => b.count));

  return (
    <div className="animate-stage-in space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">Thống kê Đo trình & VĐV</h1>
          <p className="text-xs text-secondary mt-0.5">
            Phân bổ trình độ Phong trào và DUPR từ toàn bộ hồ sơ VĐV trên hệ thống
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

      {/* 3 KPIs */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
        <div className="ps-card p-4">
          <p className="text-xs text-secondary">Tổng hồ sơ VĐV</p>
          <p className="text-2xl font-semibold tabular-nums mt-1">
            {data.totalPlayers.toLocaleString('vi-VN')}
          </p>
        </div>
        <div className="ps-card p-4">
          <p className="text-xs text-secondary">Khách vãng lai (Xé vé)</p>
          <p className="text-2xl font-semibold tabular-nums mt-1 text-status-playing">
            {data.guestPlayers.toLocaleString('vi-VN')}
          </p>
        </div>
        <div className="ps-card p-4">
          <p className="text-xs text-secondary">VĐV có điểm DUPR</p>
          <p className="text-2xl font-semibold tabular-nums mt-1 text-accent">
            {data.duprPlayers.toLocaleString('vi-VN')}
          </p>
        </div>
      </div>

      {/* Horizontal CSS Bar Distribution */}
      <div className="ps-card p-5 space-y-4">
        <h2 className="text-sm font-semibold">Phân bổ trình độ Phong trào</h2>
        <div className="space-y-3">
          {data.distribution.map((bucket) => {
            const pct = data.totalPlayers > 0 ? Math.round((bucket.count * 100) / data.totalPlayers) : 0;
            const barWidth = Math.round((bucket.count / maxBucket) * 100);
            return (
              <div key={bucket.label} className="space-y-1">
                <div className="flex items-center justify-between text-xs tabular-nums">
                  <span className="font-medium">{bucket.label}</span>
                  <span className="text-secondary">
                    {bucket.count} VĐV ({pct}%)
                  </span>
                </div>
                <div className="h-2.5 rounded-full bg-elevated overflow-hidden">
                  <div
                    className="h-full rounded-full bg-accent transition-all duration-300"
                    style={{ width: `${bucket.count > 0 ? Math.max(4, barWidth) : 0}%` }}
                  />
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Top 20 Players */}
      <div className="ps-card overflow-hidden">
        <div className="px-4 py-3 border-b border-subtle flex items-center gap-2">
          <Trophy className="w-4 h-4 text-status-playing" />
          <h2 className="text-sm font-semibold">Top 20 VĐV điểm Phong trào cao nhất</h2>
        </div>

        {data.topPlayers.length === 0 ? (
          <p className="p-6 text-center text-xs text-secondary">Chưa có hồ sơ VĐV nào.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-subtle bg-elevated/60 text-secondary">
                  <th className="py-2.5 px-4 font-medium w-12">#</th>
                  <th className="py-2.5 px-3 font-medium">VĐV</th>
                  <th className="py-2.5 px-3 font-medium">Câu lạc bộ</th>
                  <th className="py-2.5 px-3 font-medium text-right">Phong trào</th>
                  <th className="py-2.5 px-4 font-medium text-right">DUPR</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-subtle">
                {data.topPlayers.map((p, idx) => (
                  <tr key={p.playerId} className="hover:bg-elevated/40">
                    <td className="py-2.5 px-4 text-secondary tabular-nums">{idx + 1}</td>
                    <td className="py-2.5 px-3 font-medium">
                      {p.name}
                      {p.guest && (
                        <span className="ml-1.5 px-1.5 py-0.5 rounded bg-status-playing-bg text-status-playing text-[10px]">
                          Xé vé
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-secondary">{p.clubName}</td>
                    <td className="py-2.5 px-3 text-right font-semibold text-accent tabular-nums">
                      {p.recRating.toFixed(2)}
                    </td>
                    <td className="py-2.5 px-4 text-right text-secondary tabular-nums">
                      {p.duprRating != null ? p.duprRating.toFixed(3) : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
