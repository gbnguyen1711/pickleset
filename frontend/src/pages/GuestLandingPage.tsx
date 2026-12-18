/**
 * Clean unauthenticated guest landing shell with two large, thumb-friendly cards:
 * 1) Quản lý Sân CLB (sign in / register)
 * 2) Đo trình độ (5-skill radar evaluator usable directly without login)
 */
import { useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Community,
  ControlSlider,
  HalfMoon,
  LogIn,
  SunLight,
} from 'iconoir-react';
import { isDarkTheme, type ThemePreference } from '../theme';
import { SkillRadarEvaluator } from '../components/SkillSelfCheckModal';

interface Props {
  registrationEnabled?: boolean;
  enableDupr?: boolean;
  onRequestLogin: () => void;
  onRequestRegister: () => void;
  themePref: ThemePreference;
  onCycleTheme: () => void;
}

export function GuestLandingPage({
  registrationEnabled = true,
  enableDupr = true,
  onRequestLogin,
  onRequestRegister,
  themePref,
  onCycleTheme,
}: Props) {
  const [view, setView] = useState<'home' | 'quiz'>('home');

  return (
    <div className="min-h-screen bg-main text-primary pb-10">
      <header className="bg-card border-b border-subtle px-3 sm:px-4 py-2.5 sticky top-0 z-20">
        <div className="max-w-2xl mx-auto flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setView('home')}
            className="flex items-center gap-2 min-w-0 text-left"
          >
            <div className="w-8 h-8 rounded-lg bg-accent text-accent-ink flex items-center justify-center font-semibold text-sm shrink-0">
              P
            </div>
            <span className="font-semibold text-base tracking-tight truncate">PickleSet</span>
          </button>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <button
              type="button"
              onClick={onCycleTheme}
              aria-label="Đổi Sáng / Tối"
              className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl border border-subtle bg-elevated hover:border-strong transition"
            >
              {isDarkTheme(themePref) ? (
                <HalfMoon className="w-4 h-4 text-accent" />
              ) : (
                <SunLight className="w-4 h-4 text-primary" />
              )}
            </button>
            <button
              type="button"
              onClick={onRequestLogin}
              className="ps-btn-secondary !min-h-[40px] !px-3 text-xs flex items-center gap-1"
            >
              <LogIn className="w-3.5 h-3.5" />
              <span>Đăng nhập</span>
            </button>
            {registrationEnabled && (
              <button
                type="button"
                onClick={onRequestRegister}
                className="ps-btn-primary !min-h-[40px] !px-3 text-xs"
              >
                Đăng ký
              </button>
            )}
          </div>
        </div>
      </header>

      <main className="max-w-2xl mx-auto px-3 py-5 sm:p-5">
        {view === 'quiz' ? (
          <div className="animate-stage-in space-y-4">
            <button
              type="button"
              onClick={() => setView('home')}
              className="ps-btn-secondary !min-h-[42px] !px-3.5 text-xs inline-flex items-center gap-1.5"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>Về trang chính</span>
            </button>
            <SkillRadarEvaluator embedded enableDupr={enableDupr} />
          </div>
        ) : (
          <div className="animate-stage-in space-y-4 pt-2 sm:pt-6">
            <div className="space-y-1 px-0.5">
              <h1 className="text-2xl font-semibold tracking-tight">PickleSet</h1>
              <p className="text-sm text-secondary">
                Xếp cặp cân kèo & đo trình độ Pickleball
              </p>
            </div>

            <div className="grid grid-cols-1 gap-3">
              <button
                type="button"
                onClick={onRequestLogin}
                className="w-full ps-card p-5 border-l-[3px] border-l-accent hover:border-strong text-left flex items-center justify-between gap-4 active:scale-[0.99] transition min-h-[104px]"
              >
                <div className="space-y-1.5 min-w-0">
                  <div className="flex items-center gap-2 text-accent">
                    <Community className="w-5 h-5 shrink-0" />
                    <span className="text-base font-semibold text-primary">Sân Câu Lạc Bộ</span>
                  </div>
                  <p className="text-xs text-secondary">
                    Quản lý thành viên, điểm danh, xếp lịch 1 sân (4–10 người) & xuất ảnh tổng kết
                  </p>
                </div>
                <ArrowRight className="w-5 h-5 text-accent shrink-0" />
              </button>

              <button
                type="button"
                onClick={() => setView('quiz')}
                className="w-full ps-card p-5 border-l-[3px] border-l-status-queue hover:border-strong text-left flex items-center justify-between gap-4 active:scale-[0.99] transition min-h-[104px]"
              >
                <div className="space-y-1.5 min-w-0">
                  <div className="flex items-center gap-2 text-status-queue">
                    <ControlSlider className="w-5 h-5 shrink-0" />
                    <span className="text-base font-semibold text-primary">Đo trình độ</span>
                  </div>
                  <p className="text-xs text-secondary">
                    Chấm 5 kỹ thuật Serve, Drive, Dink, Drop, Reset & tải ảnh thẻ VĐV
                  </p>
                </div>
                <ArrowRight className="w-5 h-5 text-status-queue shrink-0" />
              </button>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
