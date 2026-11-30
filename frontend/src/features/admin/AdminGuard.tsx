import { Redirect } from 'expo-router';
import React from 'react';

import { useAuth } from '../auth/AuthProvider';

/** Sends signed-out visitors to the admin login; renders children otherwise. */
export function AdminGuard({ children }: { children: React.ReactNode }) {
  const { admin } = useAuth();
  if (admin.status === 'signedOut') return <Redirect href="/admin/login" />;
  return <>{children}</>;
}
