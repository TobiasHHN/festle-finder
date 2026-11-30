import React from 'react';

import { CreatorGuard } from '../../../src/features/organizer/CreatorGuard';
import { MyEventsScreen } from '../../../src/features/organizer/MyEventsScreen';

export default function MyEventsRoute() {
  return (
    <CreatorGuard>
      <MyEventsScreen />
    </CreatorGuard>
  );
}
