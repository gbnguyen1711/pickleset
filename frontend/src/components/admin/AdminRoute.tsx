import { useEffect, useState, type ReactNode } from 'react';
import { Link, Navigate } from 'react-router-dom';
import { Shield } from 'iconoir-react';
import { api, getToken } from '../../api';
import type { AuthResponse } from '../../types';

interface Props {
  children: (user: AuthResponse) => ReactNode;
}

/**
 * Route guard for `/admin/*`. Verifies the current JWT against `/api/auth/me` and
 * blocks unauthenticated or regular `USER` accounts before rendering any admin screen.
 */
export function AdminRoute({ children }: Props) {
  const [user, setUser] = useState<AuthResponse | null>(null);
  const [status, setStatus] = useState<'loading' | 'allowed' | 'unauth' | 'forbidden'>('loading');

  useEffect(() => {
    const token = getToken();
    if (!token) {
      setStatus('unauth');
      return;
    }
    api
      .me()
      .then((me) => {
        setUser(me);
        if (me.systemRole && me.systemRole !== 'USER') {
          setStatus('allowed');
        } else {
          setStatus('forbidden');
        }
      })
      .catch(() => {
        setStatus('unauth');
      });
  }, []);

  if (status === 'loading') {
    return (
      <div className="min-h-screen bg-main text-primary flex items-center justify-center p-6">
        <p className="text-sm text-secondary">Đang xác thực quyền quản trị...</p>
      </div>
    );
  }

  if (status === 'unauth') {
    return <Navigate to="/" replace />;
  }

  if (status === 'forbidden' || !user) {
    return (
      <div className="min-h-screen bg-main text-primary flex items-center justify-center p-6">
        <div className="ps-card max-w-sm w-full p-6 text-center space-y-4">
          <div className="w-11 h-11 rounded-2xl bg-status-danger-bg text-status-danger flex items-center justify-center mx-auto">
            <Shield className="w-5 h-5" />
          </div>
          <div className="space-y-1">
            <h1 className="text-base font-semibold">Không có quyền truy cập</h1>
            <p className="text-xs text-secondary leading-relaxed">
              Tài khoản của bạn không có quyền truy cập phân hệ Quản trị hệ thống PickleSet.
            </p>
          </div>
          <Link to="/" className="ps-btn-primary w-full inline-flex items-center justify-center">
            Quay lại PickleSet
          </Link>
        </div>
      </div>
    );
  }

  return <>{children(user)}</>;
}
