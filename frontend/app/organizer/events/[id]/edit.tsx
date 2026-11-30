import { router, useLocalSearchParams } from 'expo-router';
import React, { useEffect, useState } from 'react';

import { getEvent, updateEvent } from '../../../../src/api/client';
import { ApiError } from '../../../../src/api/errors';
import { CreatorGuard } from '../../../../src/features/organizer/CreatorGuard';
import { EventImages } from '../../../../src/features/organizer/EventImages';
import { EventForm } from '../../../../src/features/organizer/EventFormView';
import { fromEvent, toInput, type FormState } from '../../../../src/features/organizer/eventForm';
import { Button } from '../../../../src/ui/Button';
import { Loading } from '../../../../src/ui/Loading';
import { TextLink } from '../../../../src/ui/TextLink';
import { isUnauthorized } from '../../../../src/ui/errors';
import { Notice } from '../../../../src/ui/Notice';
import { Heading, Screen } from '../../../../src/ui/Screen';
import { SessionExpired } from '../../../../src/ui/SessionExpired';

type Load = 'loading' | 'ready' | 'notfound' | 'expired' | 'error';

function EditEvent() {
  const params = useLocalSearchParams<{ id: string; created?: string }>();
  const id = String(params.id);
  const [load, setLoad] = useState<Load>('loading');
  const [baseline, setBaseline] = useState<FormState | null>(null);
  const [serverError, setServerError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [created, setCreated] = useState(params.created === '1');
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    getEvent(id)
      .then((e) => {
        if (cancelled) return;
        setBaseline(fromEvent(e));
        setLoad('ready');
      })
      .catch((e) => {
        if (cancelled) return;
        if (isUnauthorized(e)) setLoad('expired');
        else if (e instanceof ApiError && e.status === 404) setLoad('notfound');
        else setLoad('error');
      });
    return () => {
      cancelled = true;
    };
  }, [id, attempt]);

  const TITLE = 'Veranstaltung bearbeiten';
  const BACK = { href: '/organizer/events', label: 'Meine Veranstaltungen' };
  if (load === 'expired') return <SessionExpired pool="user" standalone />;
  if (load === 'notfound') {
    return (
      <Screen title={TITLE} back={BACK}>
        <Heading>{TITLE}</Heading>
        <Notice variant="error" message="Veranstaltung nicht gefunden" />
        <TextLink href="/organizer/events">Zu meinen Veranstaltungen</TextLink>
      </Screen>
    );
  }
  if (load === 'error') {
    return (
      <Screen title={TITLE} back={BACK}>
        <Heading>{TITLE}</Heading>
        <Notice
          variant="error"
          message="Die Veranstaltung konnte nicht geladen werden."
          action={
            <Button
              label="Erneut versuchen"
              variant="secondary"
              size="sm"
              onPress={() => {
                setLoad('loading');
                setAttempt((n) => n + 1);
              }}
            />
          }
        />
      </Screen>
    );
  }
  if (load === 'loading' || !baseline) {
    return (
      <Screen title={TITLE} back={BACK}>
        <Heading>{TITLE}</Heading>
        <Loading />
      </Screen>
    );
  }

  const onSubmit = async (state: FormState) => {
    setServerError(null);
    setSaved(false);
    try {
      await updateEvent(id, { ...toInput(state), imageKeys: state.imageKeys });
      setBaseline(state);
      setCreated(false);
      setSaved(true);
    } catch (e) {
      if (isUnauthorized(e)) setLoad('expired');
      else if (e instanceof ApiError && e.status === 404) setLoad('notfound');
      else if (e instanceof ApiError && e.status === 403) setServerError('Das ist nicht deine Veranstaltung');
      else if (e instanceof ApiError && e.status === 400) setServerError(e.message);
      else setServerError('Die Veranstaltung konnte nicht gespeichert werden. Bitte versuche es erneut.');
    }
  };

  const notice = saved ? (
    <Notice variant="success" message="Gespeichert" />
  ) : created ? (
    <Notice variant="success" message="Gespeichert. Du kannst jetzt Bilder hinzufügen." />
  ) : null;

  return (
    <EventForm
      mode="edit"
      title="Veranstaltung bearbeiten"
      initial={baseline}
      onSubmit={onSubmit}
      serverError={serverError}
      notice={notice}
      imagesSlot={({ imageKeys, setImageKeys }) => <EventImages imageKeys={imageKeys} setImageKeys={setImageKeys} />}
      onBack={() => router.push('/organizer/events' as never)}
    />
  );
}

export default function EditEventRoute() {
  return (
    <CreatorGuard title="Veranstaltung bearbeiten">
      <EditEvent />
    </CreatorGuard>
  );
}
