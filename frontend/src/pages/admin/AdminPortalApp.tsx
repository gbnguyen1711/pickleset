import { Navigate, Route, Routes } from 'react-router-dom';
import { AdminLayout } from '../../components/admin/AdminLayout';
import { AdminRoute } from '../../components/admin/AdminRoute';
import { AdminAuditLogsPage } from './AdminAuditLogsPage';
import { AdminClubsPage } from './AdminClubsPage';
import { AdminOverviewPage } from './AdminOverviewPage';
import { AdminRatingsPage } from './AdminRatingsPage';
import { AdminSettingsPage } from './AdminSettingsPage';
import { AdminUsersPage } from './AdminUsersPage';

/**
 * Lazy-loaded root subtree for `/admin/*`.
 * Code-split out of the main player bundle so normal users never download admin UI code.
 */
export default function AdminPortalApp() {
  return (
    <AdminRoute>
      {(user) => (
        <AdminLayout user={user}>
          <Routes>
            <Route index element={<AdminOverviewPage />} />
            <Route path="users" element={<AdminUsersPage currentUser={user} />} />
            <Route path="clubs" element={<AdminClubsPage currentUser={user} />} />
            <Route path="ratings" element={<AdminRatingsPage />} />
            <Route path="settings" element={<AdminSettingsPage currentUser={user} />} />
            <Route
              path="audit-logs"
              element={
                user.systemRole === 'SUPER_ADMIN' ? (
                  <AdminAuditLogsPage />
                ) : (
                  <Navigate to="/admin" replace />
                )
              }
            />
            <Route path="*" element={<Navigate to="/admin" replace />} />
          </Routes>
        </AdminLayout>
      )}
    </AdminRoute>
  );
}
