import { fireEvent, render, screen } from '@testing-library/react-native';
import React from 'react';
import { View } from 'react-native';

import { ApiError } from '../../api/errors';
import { Button } from '../Button';
import { ConfirmDialog } from '../ConfirmDialog';
import { isUnauthorized } from '../errors';
import { Notice } from '../Notice';
import { Heading, Screen } from '../Screen';
import { SessionExpired } from '../SessionExpired';
import { TextField } from '../TextField';

const mockSignIn = jest.fn();
const mockReplace = jest.fn();
jest.mock('../../features/auth/AuthProvider', () => ({
  useAuth: () => ({ signIn: mockSignIn }),
}));
jest.mock('expo-router', () => ({ useRouter: () => ({ replace: mockReplace }) }));

beforeEach(() => {
  jest.clearAllMocks();
});

describe('Button', () => {
  it('renders label and handles press for every variant', async () => {
    const onPress = jest.fn();
    const variants = ['primary', 'secondary', 'danger', 'ghost'] as const;
    await render(
      <View>
        {variants.map((v) => (
          <Button key={v} label={`B-${v}`} variant={v} onPress={onPress} />
        ))}
      </View>,
    );
    for (const v of variants) await fireEvent.press(screen.getByText(`B-${v}`));
    expect(onPress).toHaveBeenCalledTimes(4);
  });

  it('disabled does not fire', async () => {
    const onPress = jest.fn();
    await render(<Button label="Speichern" disabled onPress={onPress} />);
    await fireEvent.press(screen.getByText('Speichern'));
    expect(onPress).not.toHaveBeenCalled();
  });

  it('loading blocks presses, keeps label and is busy', async () => {
    const onPress = jest.fn();
    await render(<Button label="Speichern" loading onPress={onPress} />);
    await fireEvent.press(screen.getByText('Speichern'));
    expect(onPress).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Speichern', busy: true })).toBeTruthy();
  });

  it('accessibilityLabel overrides the name', async () => {
    await render(<Button label="X" accessibilityLabel="Schließen" />);
    expect(screen.getByRole('button', { name: 'Schließen' })).toBeTruthy();
  });
});

describe('TextField', () => {
  it('shows label and reports changes', async () => {
    const onChange = jest.fn();
    await render(<TextField label="Titel" value="" onChangeText={onChange} />);
    expect(screen.getByText('Titel')).toBeTruthy();
    await fireEvent.changeText(screen.getByLabelText('Titel'), 'Party');
    expect(onChange).toHaveBeenCalledWith('Party');
  });

  it('shows error text and live counter', async () => {
    await render(<TextField label="Titel" value="abc" onChangeText={() => {}} maxLength={10} error="Pflichtfeld" />);
    expect(screen.getByText('Pflichtfeld')).toBeTruthy();
    expect(screen.getByText('3/10')).toBeTruthy();
  });

  it('shows hint when there is no error and forwards the ref', async () => {
    const ref = React.createRef<any>();
    await render(<TextField ref={ref} label="Ort" value="" onChangeText={() => {}} hint="Straße, Stadt" multiline />);
    expect(screen.getByText('Straße, Stadt')).toBeTruthy();
    expect(ref.current).toBeTruthy();
  });
});

describe('Notice', () => {
  it('error uses alert role, others status', async () => {
    await render(
      <View>
        <Notice variant="error" message="Fehler" testID="n-err" />
        <Notice variant="success" message="Gespeichert" testID="n-ok" />
        <Notice message="Info" testID="n-info" />
      </View>,
    );
    expect(screen.getByTestId('n-err').props.role).toBe('alert');
    expect(screen.getByTestId('n-ok').props.role).toBe('status');
    expect(screen.getByTestId('n-info').props.role).toBe('status');
    expect(screen.getByText('Fehler')).toBeTruthy();
  });

  it('dismiss button calls onDismiss', async () => {
    const onDismiss = jest.fn();
    await render(<Notice message="Hi" onDismiss={onDismiss} />);
    await fireEvent.press(screen.getByRole('button', { name: 'Hinweis schließen' }));
    expect(onDismiss).toHaveBeenCalled();
  });
});

describe('ConfirmDialog', () => {
  const base = { title: 'Löschen?', message: 'Wirklich löschen?', confirmLabel: 'Löschen', onConfirm: jest.fn(), onCancel: jest.fn() };

  it('confirm and cancel call their handlers', async () => {
    await render(<ConfirmDialog {...base} visible destructive />);
    expect(screen.getByText('Wirklich löschen?')).toBeTruthy();
    await fireEvent.press(screen.getByText('Löschen'));
    expect(base.onConfirm).toHaveBeenCalledTimes(1);
    await fireEvent.press(screen.getByText('Abbrechen'));
    expect(base.onCancel).toHaveBeenCalledTimes(1);
  });

  it('renders nothing when not visible', async () => {
    await render(<ConfirmDialog {...base} visible={false} />);
    expect(screen.queryByText('Wirklich löschen?')).toBeNull();
  });

  it('busy disables cancel', async () => {
    await render(<ConfirmDialog {...base} visible busy />);
    await fireEvent.press(screen.getByText('Abbrechen'));
    expect(base.onCancel).not.toHaveBeenCalled();
  });
});

describe('SessionExpired', () => {
  it('user pool re-signs in as user', async () => {
    await render(<SessionExpired pool="user" />);
    expect(screen.getByText('Sitzung abgelaufen')).toBeTruthy();
    await fireEvent.press(screen.getByText('Erneut anmelden'));
    expect(mockSignIn).toHaveBeenCalledWith('user');
    expect(mockReplace).not.toHaveBeenCalled();
  });

  it('admin pool routes to /admin/login', async () => {
    await render(<SessionExpired pool="admin" />);
    await fireEvent.press(screen.getByText('Erneut anmelden'));
    expect(mockReplace).toHaveBeenCalledWith('/admin/login');
    expect(mockSignIn).not.toHaveBeenCalled();
  });
});

describe('Screen / Heading', () => {
  it('renders children', async () => {
    await render(
      <Screen>
        <Heading>Titel</Heading>
      </Screen>,
    );
    expect(screen.getByText('Titel')).toBeTruthy();
  });
});

describe('isUnauthorized', () => {
  it('is true only for ApiError 401', () => {
    expect(isUnauthorized(new ApiError(401, 'unauthorized', 'x'))).toBe(true);
    expect(isUnauthorized(new ApiError(403, 'forbidden', 'x'))).toBe(false);
    expect(isUnauthorized(new Error('x'))).toBe(false);
    expect(isUnauthorized(null)).toBe(false);
  });
});
