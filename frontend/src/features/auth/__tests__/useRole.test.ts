import { act, renderHook, waitFor } from '@testing-library/react-native';

import { getMe } from '../../../api/client';
import { ApiError } from '../../../api/errors';
import { useAuth } from '../AuthProvider';
import { useRole } from '../useRole';

jest.mock('../AuthProvider', () => ({ useAuth: jest.fn() }));
jest.mock('../../../api/client', () => ({ getMe: jest.fn() }));

const mockAuth = useAuth as jest.Mock;
const mockMe = getMe as jest.Mock;

function signedIn(on: boolean) {
  mockAuth.mockReturnValue({ user: { status: on ? 'signedIn' : 'signedOut' } });
}

beforeEach(() => {
  jest.resetAllMocks();
  signedIn(true);
});

describe('useRole (AC-10, AC-11)', () => {
  it('signed out: no API call', async () => {
    signedIn(false);
    const { result } = await renderHook(() => useRole());
    expect(result.current.status).toBe('signedOut');
    expect(result.current.role).toBeNull();
    expect(mockMe).not.toHaveBeenCalled();
  });

  it('viewer when no creator group', async () => {
    mockMe.mockResolvedValue({ sub: 's', groups: [], issuer: 'i' });
    const { result } = await renderHook(() => useRole());
    await waitFor(() => expect(result.current.status).toBe('ready'));
    expect(result.current.role).toBe('viewer');
  });

  it('creator when groups include creator', async () => {
    mockMe.mockResolvedValue({ sub: 's', groups: ['creator'], issuer: 'i' });
    const { result } = await renderHook(() => useRole());
    await waitFor(() => expect(result.current.role).toBe('creator'));
    expect(result.current.status).toBe('ready');
  });

  it('error', async () => {
    mockMe.mockRejectedValue(new ApiError(500, 'internal', 'boom'));
    const { result } = await renderHook(() => useRole());
    await waitFor(() => expect(result.current.status).toBe('error'));
    expect(result.current.unauthorized).toBe(false);
    expect(result.current.role).toBeNull();
  });

  it('401 sets unauthorized', async () => {
    mockMe.mockRejectedValue(new ApiError(401, 'unauthorized', 'no'));
    const { result } = await renderHook(() => useRole());
    await waitFor(() => expect(result.current.status).toBe('error'));
    expect(result.current.unauthorized).toBe(true);
  });

  it('reload refetches and updates role', async () => {
    mockMe.mockResolvedValueOnce({ sub: 's', groups: [], issuer: 'i' });
    const { result } = await renderHook(() => useRole());
    await waitFor(() => expect(result.current.role).toBe('viewer'));
    mockMe.mockResolvedValueOnce({ sub: 's', groups: ['creator'], issuer: 'i' });
    await act(async () => result.current.reload());
    await waitFor(() => expect(result.current.role).toBe('creator'));
    expect(mockMe).toHaveBeenCalledTimes(2);
  });
});
