import { fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import React from 'react';

import { ApiError } from '../../../api/errors';
import type { OrganizerRequest } from '../../../api/types';
import { RequestList } from '../RequestList';

const mockList = jest.fn();
const mockApprove = jest.fn();
const mockReject = jest.fn();

jest.mock('../../../api/client', () => ({
  listOrganizerRequests: (...a: unknown[]) => mockList(...a),
  approveOrganizerRequest: (...a: unknown[]) => mockApprove(...a),
  rejectOrganizerRequest: (...a: unknown[]) => mockReject(...a),
}));
jest.mock('../../auth/AuthProvider', () => ({
  useAuth: () => ({ admin: { status: 'signedIn' }, signIn: jest.fn(), signOut: jest.fn() }),
}));
jest.mock('expo-router', () => ({
  useRouter: () => ({ replace: jest.fn(), push: jest.fn() }),
  Link: ({ children }: { children: React.ReactNode }) => children,
}));

function req(id: string, over: Partial<OrganizerRequest> = {}): OrganizerRequest {
  return {
    userId: id,
    displayName: `Name ${id}`,
    contact: `${id}@example.com`,
    status: 'pending',
    createdAt: '2026-03-05T10:00:00Z',
    updatedAt: '2026-03-05T10:00:00Z',
    decidedBy: null,
    decidedAt: null,
    ...over,
  };
}

function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

beforeEach(() => {
  jest.clearAllMocks();
  mockList.mockResolvedValue({ items: [req('a', { note: 'Zeile 1\nZeile 2' }), req('b')] });
});

async function openConfirm(buttonLabel: string) {
  await fireEvent.press(await screen.findByLabelText(buttonLabel));
}

describe('RequestList', () => {
  it('AC-26: lists pending requests with fields', async () => {
    await render(<RequestList />);
    expect(await screen.findByText('Name a')).toBeTruthy();
    expect(mockList).toHaveBeenCalledWith({ status: 'pending', limit: 20 });
    expect(screen.getByText('a@example.com')).toBeTruthy();
    expect(screen.getByText('Zeile 1\nZeile 2')).toBeTruthy();
    expect(screen.getAllByText(/Angefragt am .*2026/).length).toBe(2);
    expect(screen.getAllByText('Freigeben').length).toBe(2);
  });

  it('AC-26: filter changes the status param; decided rows are read-only', async () => {
    await render(<RequestList />);
    await screen.findByText('Name a');
    mockList.mockResolvedValue({
      items: [req('c', { status: 'approved', decidedAt: '2026-03-06T10:00:00Z', decidedBy: 'adm' })],
    });
    await fireEvent.press(screen.getByLabelText('Freigegeben'));
    expect(await screen.findByText('Name c')).toBeTruthy();
    expect(mockList).toHaveBeenLastCalledWith({ status: 'approved', limit: 20 });
    expect(screen.getByText(/Freigegeben · Entschieden am .*2026/)).toBeTruthy();
    expect(screen.queryByLabelText('Name c freigeben')).toBeNull();
    expect(screen.queryByLabelText('Name c ablehnen')).toBeNull();
    mockList.mockResolvedValue({ items: [] });
    await fireEvent.press(screen.getByLabelText('Abgelehnt'));
    expect(await screen.findByText('Keine abgelehnten Anfragen')).toBeTruthy();
    expect(mockList).toHaveBeenLastCalledWith({ status: 'rejected', limit: 20 });
  });

  it('AC-26: empty texts', async () => {
    mockList.mockResolvedValue({ items: [] });
    await render(<RequestList />);
    expect(await screen.findByText('Keine offenen Anfragen')).toBeTruthy();
    await fireEvent.press(screen.getByLabelText('Freigegeben'));
    expect(await screen.findByText('Keine freigegebenen Anfragen')).toBeTruthy();
  });

  it('AC-26: Mehr laden appends with cursor', async () => {
    mockList.mockResolvedValueOnce({ items: [req('a')], nextCursor: 'c1' });
    mockList.mockResolvedValueOnce({ items: [req('b')] });
    await render(<RequestList />);
    await screen.findByText('Name a');
    await fireEvent.press(screen.getByText('Mehr laden'));
    expect(await screen.findByText('Name b')).toBeTruthy();
    expect(mockList).toHaveBeenLastCalledWith({ status: 'pending', limit: 20, cursor: 'c1' });
    expect(screen.getByText('Name a')).toBeTruthy();
    expect(screen.queryByText('Mehr laden')).toBeNull();
  });

  it('shows error with retry', async () => {
    mockList.mockRejectedValueOnce(new ApiError(500, 'INTERNAL', 'x'));
    await render(<RequestList />);
    expect(await screen.findByText('Die Anfragen konnten nicht geladen werden.')).toBeTruthy();
    await fireEvent.press(screen.getByText('Erneut versuchen'));
    expect(await screen.findByText('Name a')).toBeTruthy();
  });

  it('401 on list shows SessionExpired', async () => {
    mockList.mockRejectedValueOnce(new ApiError(401, 'UNAUTHORIZED', 'x'));
    await render(<RequestList />);
    expect(await screen.findByText(/Sitzung/)).toBeTruthy();
  });

  it('AC-27: approve confirms, calls once, shows busy, removes row', async () => {
    const d = deferred<OrganizerRequest>();
    mockApprove.mockReturnValue(d.promise);
    await render(<RequestList />);
    await openConfirm('Name a freigeben');
    expect(screen.getByText('Anfrage freigeben?')).toBeTruthy();
    expect(screen.getByText(/„Name a“/)).toBeTruthy();
    expect(mockApprove).not.toHaveBeenCalled();
    const confirmBtns = screen.getAllByText('Freigeben');
    await fireEvent.press(confirmBtns[confirmBtns.length - 1]);
    expect(mockApprove).toHaveBeenCalledTimes(1);
    expect(mockApprove).toHaveBeenCalledWith('a');
    expect(screen.getByLabelText('Name a freigeben').props.accessibilityState.busy).toBe(true);
    expect(screen.getByLabelText('Name a ablehnen').props.accessibilityState.disabled).toBe(true);
    d.resolve(req('a', { status: 'approved' }));
    expect(within(await screen.findByTestId('request-notice')).getByText('Freigegeben')).toBeTruthy();
    await waitFor(() => expect(screen.queryByText('Name a')).toBeNull());
    expect(screen.getByText('Name b')).toBeTruthy();
    expect(mockApprove).toHaveBeenCalledTimes(1);
  });

  it('AC-27: reject confirms and removes row', async () => {
    mockReject.mockResolvedValue(req('a', { status: 'rejected' }));
    await render(<RequestList />);
    await openConfirm('Name a ablehnen');
    expect(screen.getByText('Anfrage ablehnen?')).toBeTruthy();
    const btns = screen.getAllByText('Ablehnen');
    await fireEvent.press(btns[btns.length - 1]);
    expect(mockReject).toHaveBeenCalledWith('a');
    expect(within(await screen.findByTestId('request-notice')).getByText('Abgelehnt')).toBeTruthy();
    await waitFor(() => expect(screen.queryByText('Name a')).toBeNull());
  });

  it('AC-27: cancel makes no call', async () => {
    await render(<RequestList />);
    await openConfirm('Name a freigeben');
    await fireEvent.press(screen.getByText('Abbrechen'));
    expect(mockApprove).not.toHaveBeenCalled();
    expect(screen.queryByText('Anfrage freigeben?')).toBeNull();
    expect(screen.getByText('Name a')).toBeTruthy();
  });

  async function confirmApprove() {
    await openConfirm('Name a freigeben');
    const btns = screen.getAllByText('Freigeben');
    await fireEvent.press(btns[btns.length - 1]);
  }

  it('AC-29: 409 REQUEST_NOT_PENDING removes row with info notice', async () => {
    mockApprove.mockRejectedValue(new ApiError(409, 'REQUEST_NOT_PENDING', 'x'));
    await render(<RequestList />);
    await confirmApprove();
    expect(await screen.findByText('Wurde bereits entschieden')).toBeTruthy();
    expect(screen.queryByText('Name a')).toBeNull();
  });

  it('AC-29: 404 shows error, keeps row', async () => {
    mockApprove.mockRejectedValue(new ApiError(404, 'USER_NOT_FOUND', 'x'));
    await render(<RequestList />);
    await confirmApprove();
    expect(await screen.findByText('Benutzer oder Anfrage nicht gefunden')).toBeTruthy();
    expect(screen.getByText('Name a')).toBeTruthy();
  });

  it('AC-29: 500 keeps row and re-enables buttons', async () => {
    mockApprove.mockRejectedValue(new ApiError(500, 'INTERNAL', 'x'));
    await render(<RequestList />);
    await confirmApprove();
    expect(await screen.findByText('Fehler, bitte erneut versuchen')).toBeTruthy();
    expect(screen.getByText('Name a')).toBeTruthy();
    expect(screen.getByLabelText('Name a freigeben').props.accessibilityState.disabled).toBe(false);
  });

  it('AC-29: 401 on action shows SessionExpired', async () => {
    mockApprove.mockRejectedValue(new ApiError(401, 'UNAUTHORIZED', 'x'));
    await render(<RequestList />);
    await confirmApprove();
    expect(await screen.findByText(/Sitzung/)).toBeTruthy();
  });
});
