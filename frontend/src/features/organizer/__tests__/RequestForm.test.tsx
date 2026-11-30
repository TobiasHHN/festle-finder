import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import React from 'react';
import { TextInput } from 'react-native';

import { ApiError } from '../../../api/errors';
import { RequestForm } from '../RequestForm';

const mockReplace = jest.fn();
const mockCreate = jest.fn();
const mockProfile = jest.fn();
const mockSignIn = jest.fn();

jest.mock('expo-router', () => {
  return {
    Link: ({ href, children }: { href: string; children: React.ReactElement }) => require('react').cloneElement(children, { href }),
    useRouter: () => ({ replace: (...a: unknown[]) => mockReplace(...a), push: jest.fn(), back: jest.fn() }),
  };
});
jest.mock('../../../api/client', () => ({
  createOrganizerRequest: (...a: unknown[]) => mockCreate(...a),
  getMyProfile: (...a: unknown[]) => mockProfile(...a),
}));
jest.mock('../../auth/AuthProvider', () => ({
  useAuth: () => ({ signIn: (...a: unknown[]) => mockSignIn(...a) }),
}));


/** Returns the TextInput instances on which focus() was called, as their props.testID/accessibilityLabel. */
function spyFocus() {
  const spy = jest.spyOn(TextInput.prototype, 'focus');
  return {
    spy,
    labels: () => spy.mock.contexts.map((c) => (c as { props: { accessibilityLabel?: string } }).props.accessibilityLabel),
  };
}

async function fillValid() {
  await fireEvent.changeText(screen.getByTestId('request-displayName'), '  Anna Berg ');
  await fireEvent.changeText(screen.getByTestId('request-contact'), ' anna@example.com ');
}

beforeEach(() => {
  jest.clearAllMocks();
  mockProfile.mockRejectedValue(new ApiError(404, 'PROFILE_NOT_FOUND', 'nope'));
});

describe('RequestForm (AC-9)', () => {
  it('pre-fills display name from the profile', async () => {
    mockProfile.mockResolvedValue({ firstName: 'Anna', lastName: 'Berg' });
    await render(<RequestForm />);
    await waitFor(() => expect(screen.getByTestId('request-displayName').props.value).toBe('Anna Berg'));
  });

  it('ignores a missing profile (404)', async () => {
    await render(<RequestForm />);
    expect(screen.getByTestId('request-displayName').props.value).toBe('');
    // the route owns the heading; the form must not repeat it
    expect(screen.queryByRole('heading')).toBeNull();
  });

  it('has email attributes and a note counter', async () => {
    await render(<RequestForm />);
    const c = screen.getByTestId('request-contact');
    expect(c.props.keyboardType).toBe('email-address');
    expect(c.props.inputMode).toBe('email');
    expect(c.props.autoComplete).toBe('email');
    expect(c.props.autoCapitalize).toBe('none');
    expect(c.props.spellCheck).toBe(false);
    expect(c.props.placeholder).toBe('name@beispiel.de…');
    expect(screen.getByTestId('request-displayName').props.autoComplete).toBe('nickname');
    expect(screen.getByText('0/500')).toBeTruthy();
    await fireEvent.changeText(screen.getByTestId('request-note'), 'Hallo');
    expect(screen.getByText('5/500')).toBeTruthy();
  });

  it('client errors: messages, no request', async () => {
    await render(<RequestForm />);
    await fireEvent.press(screen.getByText('Anfrage senden'));
    expect(screen.getByText('Bitte gib einen Anzeigenamen an.')).toBeTruthy();
    expect(screen.getByText('Bitte gib eine Kontakt-E-Mail an.')).toBeTruthy();
    expect(mockCreate).not.toHaveBeenCalled();
  });

  it('client errors: focuses the first invalid field (AC-18)', async () => {
    await render(<RequestForm />);
    const { labels } = spyFocus();
    await fireEvent.press(screen.getByText('Anfrage senden'));
    expect(labels()).toEqual(['Anzeigename']);
  });

  it('success: trimmed body, then router.replace("/account")', async () => {
    mockCreate.mockResolvedValue({ status: 'pending' });
    await render(<RequestForm />);
    await fillValid();
    await fireEvent.press(screen.getByText('Anfrage senden'));
    await waitFor(() => expect(mockReplace).toHaveBeenCalledWith('/account'));
    expect(mockCreate).toHaveBeenCalledTimes(1);
    expect(mockCreate).toHaveBeenCalledWith({ displayName: 'Anna Berg', contact: 'anna@example.com' });
  });

  it('409 REQUEST_PENDING', async () => {
    mockCreate.mockRejectedValue(new ApiError(409, 'REQUEST_PENDING', 'x'));
    await render(<RequestForm />);
    await fillValid();
    await fireEvent.press(screen.getByText('Anfrage senden'));
    expect(await screen.findByText('Du hast bereits eine offene Anfrage.')).toBeTruthy();
    expect(screen.getByText('Zurück zum Konto')).toBeTruthy();
    expect(screen.queryByTestId('request-displayName')).toBeNull();
    expect(mockReplace).not.toHaveBeenCalled();
  });

  it('409 ALREADY_APPROVED', async () => {
    mockCreate.mockRejectedValue(new ApiError(409, 'ALREADY_APPROVED', 'x'));
    await render(<RequestForm />);
    await fillValid();
    await fireEvent.press(screen.getByText('Anfrage senden'));
    expect(await screen.findByText('Du bist bereits als Veranstalter freigeschaltet.')).toBeTruthy();
  });

  it('400 shows the server message', async () => {
    mockCreate.mockRejectedValue(new ApiError(400, 'VALIDATION_ERROR', 'Kontakt ungültig'));
    await render(<RequestForm />);
    await fillValid();
    await fireEvent.press(screen.getByText('Anfrage senden'));
    expect(await screen.findByText('Kontakt ungültig')).toBeTruthy();
  });

  it('401 shows the session-expired notice', async () => {
    mockCreate.mockRejectedValue(new ApiError(401, 'UNAUTHORIZED', 'x'));
    await render(<RequestForm />);
    await fillValid();
    await fireEvent.press(screen.getByText('Anfrage senden'));
    expect(await screen.findByText('Sitzung abgelaufen')).toBeTruthy();
  });

  it('other errors show a generic message and allow retry', async () => {
    mockCreate.mockRejectedValue(new ApiError(500, 'INTERNAL', 'boom'));
    await render(<RequestForm />);
    await fillValid();
    await fireEvent.press(screen.getByText('Anfrage senden'));
    expect(await screen.findByText(/konnte nicht gesendet werden/)).toBeTruthy();
    expect(screen.getByText('Anfrage senden')).toBeTruthy();
  });
});
