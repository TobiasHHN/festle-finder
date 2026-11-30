import { fireEvent, render, screen } from '@testing-library/react-native';
import React from 'react';
import { Text } from 'react-native';

import { Button } from '../Button';
import { Card } from '../Card';
import { formatDate, formatDateTime } from '../format';
import { LinkButton } from '../LinkButton';
import { Loading } from '../Loading';
import { Notice } from '../Notice';
import { Screen } from '../Screen';
import { SessionExpired } from '../SessionExpired';

jest.mock('expo-router', () => {
  const React = require('react');
  return {
    useRouter: () => ({ replace: jest.fn() }),
    Link: ({ href, children }: { href: string; children: React.ReactElement }) =>
      React.cloneElement(children, { href }),
  };
});
jest.mock('../../features/auth/AuthProvider', () => ({ useAuth: () => ({ signIn: jest.fn() }) }));

describe('Card', () => {
  it('renders the title as a level-2 heading', async () => {
    await render(
      <Card title="Bilder">
        <Text>Inhalt</Text>
      </Card>,
    );
    const h = screen.getByRole('heading', { name: 'Bilder' });
    expect(h.props['aria-level']).toBe(2);
    expect(screen.getByText('Inhalt')).toBeTruthy();
  });

  it('renders without title', async () => {
    await render(<Card><Text>x</Text></Card>);
    expect(screen.queryByRole('heading')).toBeNull();
  });
});

describe('LinkButton', () => {
  it('passes href through and has link role', async () => {
    await render(<LinkButton href="/organizer/new" label="Neu" />);
    const link = screen.getByRole('link', { name: 'Neu' });
    expect(link.props.href).toBe('/organizer/new');
  });
});

describe('Loading', () => {
  it('has status role with nbsp ellipsis label', async () => {
    await render(<Loading testID="l" />);
    expect(screen.getByTestId('l').props.role).toBe('status');
    expect(screen.getByText('Lädt …')).toBeTruthy();
  });
});

describe('Button states', () => {
  it('disabled+loading is busy and blocks presses', async () => {
    const onPress = jest.fn();
    await render(<Button label="Senden" disabled loading onPress={onPress} />);
    await fireEvent.press(screen.getByText('Senden'));
    expect(onPress).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Senden', busy: true })).toBeTruthy();
  });

  it('supports danger-ghost and size sm', async () => {
    const onPress = jest.fn();
    await render(<Button label="Löschen" variant="danger-ghost" size="sm" onPress={onPress} />);
    await fireEvent.press(screen.getByText('Löschen'));
    expect(onPress).toHaveBeenCalledTimes(1);
  });
});

describe('Notice action', () => {
  it('renders the action inside the notice', async () => {
    await render(<Notice variant="error" message="Doppelt" action={<Button label="Zum Konto" />} />);
    expect(screen.getByText('Doppelt')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Zum Konto' })).toBeTruthy();
  });
});

describe('SessionExpired standalone / Screen back', () => {
  it('standalone renders heading inside a main screen', async () => {
    await render(<SessionExpired pool="user" standalone />);
    expect(screen.getByRole('heading', { name: 'Sitzung abgelaufen' }).props['aria-level']).toBe(2);
  });

  it('Screen back renders an arrow link', async () => {
    await render(
      <Screen back={{ href: '/account', label: 'Zum Konto' }}>
        <Text>x</Text>
      </Screen>,
    );
    expect(screen.getByRole('link').props.href).toBe('/account');
    expect(screen.getByText('← Zum Konto')).toBeTruthy();
  });
});

describe('format', () => {
  it('formats dates in de-DE', () => {
    expect(formatDate('2026-11-27T20:00:00Z')).toMatch(/27\.11\.2026/);
    expect(formatDateTime('2026-11-27T20:00:00Z')).toMatch(/27\.11\.2026.*\d{2}:\d{2}/);
  });

  it('returns invalid input unchanged', () => {
    expect(formatDate('nope')).toBe('nope');
  });
});
