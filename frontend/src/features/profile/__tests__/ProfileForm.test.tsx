import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import React from 'react';
import { TextInput } from 'react-native';

import { ApiError } from '../../../api/errors';
import { ProfileForm } from '../ProfileForm';


/** Returns the TextInput instances on which focus() was called, as their props.testID/accessibilityLabel. */
function spyFocus() {
  const spy = jest.spyOn(TextInput.prototype, 'focus');
  return {
    spy,
    labels: () => spy.mock.contexts.map((c) => (c as { props: { accessibilityLabel?: string } }).props.accessibilityLabel),
  };
}

async function fill(first: string, last: string) {
  await fireEvent.changeText(screen.getByTestId('profile-first-name'), first);
  await fireEvent.changeText(screen.getByTestId('profile-last-name'), last);
}

describe('ProfileForm (AC-5, AC-6)', () => {
  it('shows title and labels', async () => {
    await render(<ProfileForm onSubmit={jest.fn()} />);
    expect(screen.getByText('Vorname')).toBeTruthy();
    expect(screen.getByText('Nachname')).toBeTruthy();
  });

  it('invalid input: messages, no submit', async () => {
    const onSubmit = jest.fn();
    await render(<ProfileForm onSubmit={onSubmit} />);
    await fireEvent.press(screen.getByText('Profil speichern'));
    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.getAllByText('Bitte gib einen Namen ein.')).toHaveLength(2);
  });

  it('invalid input: focuses the first invalid field (AC-18)', async () => {
    await render(<ProfileForm onSubmit={jest.fn()} />);
    const { labels } = spyFocus();
    await fireEvent.press(screen.getByText('Profil speichern'));
    expect(labels()[0]).toBe('Vorname');
    expect(labels()).not.toContain('Nachname');
  });

  it('valid input: onSubmit with trimmed values', async () => {
    const onSubmit = jest.fn().mockResolvedValue(undefined);
    await render(<ProfileForm onSubmit={onSubmit} />);
    await fill('  Anna ', ' Berg  ');
    await fireEvent.press(screen.getByText('Profil speichern'));
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit).toHaveBeenCalledWith({ firstName: 'Anna', lastName: 'Berg' });
  });

  it('shows server error message', async () => {
    const onSubmit = jest.fn().mockRejectedValue(new ApiError(400, 'VALIDATION', 'Name ungültig'));
    await render(<ProfileForm onSubmit={onSubmit} />);
    await fill('Anna', 'Berg');
    await fireEvent.press(screen.getByText('Profil speichern'));
    expect(await screen.findByText('Name ungültig')).toBeTruthy();
  });

  it('loading state blocks double submit', async () => {
    let resolve!: () => void;
    const onSubmit = jest.fn().mockReturnValue(new Promise<void>((r) => (resolve = r)));
    await render(<ProfileForm onSubmit={onSubmit} />);
    await fill('Anna', 'Berg');
    const first = fireEvent.press(screen.getByTestId('profile-submit'));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    resolve();
    await first;
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });
});
