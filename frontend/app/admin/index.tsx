import React from 'react';

import { AdminDashboard } from '../../src/features/admin/AdminDashboard';
import { AdminGuard } from '../../src/features/admin/AdminGuard';
import { RequestList } from '../../src/features/admin/RequestList';

export default function AdminIndex() {
  return (
    <AdminGuard>
      <AdminDashboard requests={<RequestList />} />
    </AdminGuard>
  );
}
