import { Stack, useLocalSearchParams } from 'expo-router';
import React, { useEffect, useState } from 'react';
import { Platform } from 'react-native';

import { AdminDeleteButton } from '../../src/features/admin/AdminDeleteButton';
import { useAuth } from '../../src/features/auth/AuthProvider';
import { EventDetailsScreen } from '../../src/features/details/EventDetailsScreen';

const DEFAULT_TITLE = 'Veranstaltung';

export default function EventDetailsRoute() {
  const params = useLocalSearchParams<{ id: string | string[] }>();
  const id = Array.isArray(params.id) ? (params.id[0] ?? '') : String(params.id ?? '');
  const { admin } = useAuth();
  const isAdmin = admin.status === 'signedIn';
  const [title, setTitle] = useState(DEFAULT_TITLE);

  // This Expo Router version does not map Stack.Screen's title to document.title on web.
  useEffect(() => {
    if (Platform.OS === 'web' && typeof document !== 'undefined') document.title = title;
  }, [title]);

  return (
    <>
      <Stack.Screen options={{ title }} />
      <EventDetailsScreen
        id={id}
        onTitle={setTitle}
        renderActions={
          isAdmin ? (e) => <AdminDeleteButton eventId={e.id} title={e.title} /> : undefined
        }
      />
    </>
  );
}
