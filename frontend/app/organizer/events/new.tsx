import { router } from 'expo-router';
import React, { useMemo, useState } from 'react';

import { createEvent } from '../../../src/api/client';
import { ApiError } from '../../../src/api/errors';
import { CreatorGuard } from '../../../src/features/organizer/CreatorGuard';
import { EventForm } from '../../../src/features/organizer/EventFormView';
import { emptyForm, toInput, type FormState } from '../../../src/features/organizer/eventForm';
import { isUnauthorized } from '../../../src/ui/errors';
import { SessionExpired } from '../../../src/ui/SessionExpired';

function NewEvent() {
  const initial = useMemo(emptyForm, []);
  const [serverError, setServerError] = useState<string | null>(null);
  const [expired, setExpired] = useState(false);

  if (expired) return <SessionExpired pool="user" standalone />;

  const onSubmit = async (state: FormState) => {
    setServerError(null);
    try {
      const created = await createEvent(toInput(state));
      router.replace(`/organizer/events/${created.id}/edit?created=1` as never);
    } catch (e) {
      if (isUnauthorized(e)) setExpired(true);
      else if (e instanceof ApiError && e.status === 400) setServerError(e.message);
      else setServerError('Die Veranstaltung konnte nicht gespeichert werden. Bitte versuche es erneut.');
    }
  };

  return (
    <EventForm
      mode="create"
      title="Neue Veranstaltung"
      initial={initial}
      onSubmit={onSubmit}
      serverError={serverError}
      onBack={() => router.push('/organizer/events' as never)}
    />
  );
}

export default function NewEventRoute() {
  return (
    <CreatorGuard title="Neue Veranstaltung">
      <NewEvent />
    </CreatorGuard>
  );
}
