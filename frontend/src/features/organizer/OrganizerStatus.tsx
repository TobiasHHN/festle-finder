import React from 'react';
import { StyleSheet, Text } from 'react-native';

import { useAuth } from '../auth/AuthProvider';
import { Button } from '../../ui/Button';
import { Card } from '../../ui/Card';
import { LinkButton } from '../../ui/LinkButton';
import { Loading } from '../../ui/Loading';
import { Notice } from '../../ui/Notice';
import { SessionExpired } from '../../ui/SessionExpired';
import { formatDate } from '../../ui/format';
import { colors, typography } from '../map/theme';
import { useOrganizerStatus, type OrganizerStatusState } from './useOrganizerStatus';

export interface OrganizerStatusViewProps {
  state: OrganizerStatusState;
  onRetry: () => void;
}

function titleFor(kind: OrganizerStatusState['kind']): string {
  switch (kind) {
    case 'pending':
      return 'Anfrage in Prüfung';
    case 'rejected':
      return 'Anfrage abgelehnt';
    case 'creator':
    case 'approved':
    case 'needsRelogin':
      return 'Du bist Veranstalter';
    default:
      return 'Veranstalter werden';
  }
}

function Body({ state, onRetry }: OrganizerStatusViewProps) {
  const { signOut } = useAuth();
  switch (state.kind) {
    case 'loading':
      return <Loading />;
    case 'none':
      return (
        <>
          <Text style={styles.text}>
            Du möchtest eigene Veranstaltungen veröffentlichen? Stelle eine Anfrage, ein Admin schaltet dich frei.
          </Text>
          <LinkButton href="/organizer/request" label="Veranstalter werden" />
        </>
      );
    case 'pending':
      return <Text style={styles.text}>{`Deine Anfrage wird geprüft (seit ${formatDate(state.createdAt)})`}</Text>;
    case 'rejected':
      return (
        <>
          <Text style={styles.text}>Deine Anfrage wurde abgelehnt</Text>
          <LinkButton href="/organizer/request" label="Erneut anfragen" variant="secondary" />
        </>
      );
    case 'creator':
      return (
        <>
          {state.justApproved ? <Notice variant="success" message="Du bist jetzt Veranstalter" /> : null}
          <LinkButton href="/organizer/events" label="Meine Veranstaltungen" />
        </>
      );
    case 'approved':
    case 'needsRelogin':
      return (
        <Notice
          variant="info"
          message="Bitte melde dich ab und wieder an"
          action={<Button label="Abmelden" variant="secondary" size="sm" onPress={() => signOut('user')} />}
        />
      );
    case 'error':
      if (state.unauthorized) return <SessionExpired pool="user" />;
      return (
        <>
          <Notice variant="error" message="Der Status deiner Anfrage konnte nicht geladen werden." />
          <Button label="Erneut versuchen" variant="secondary" onPress={onRetry} />
        </>
      );
  }
}

export function OrganizerStatusView({ state, onRetry }: OrganizerStatusViewProps) {
  return (
    <Card title={titleFor(state.kind)} testID="organizer-status">
      <Body state={state} onRetry={onRetry} />
    </Card>
  );
}

export default function OrganizerStatus() {
  const { state, reload } = useOrganizerStatus();
  return <OrganizerStatusView state={state} onRetry={reload} />;
}

const styles = StyleSheet.create({
  text: { ...typography.body, color: colors.text },
});
