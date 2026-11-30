import { renderHook, waitFor } from '@testing-library/react-native';

import { getMe, getMyOrganizerRequest } from '../../../api/client';
import { ApiError } from '../../../api/errors';
import { useAuth } from '../../auth/AuthProvider';
import { useOrganizerStatus } from '../useOrganizerStatus';

jest.mock('../../auth/AuthProvider', () => ({ useAuth: jest.fn() }));
jest.mock('../../../api/client', () => ({ getMe: jest.fn(), getMyOrganizerRequest: jest.fn() }));

const mockAuth = useAuth as jest.Mock;
const mockMe = getMe as jest.Mock;
const mockReq = getMyOrganizerRequest as jest.Mock;
const refreshSession = jest.fn();

const viewer = { sub: 's', groups: [], issuer: 'i' };
const creator = { sub: 's', groups: ['creator'], issuer: 'i' };
const request = (status: string) => ({ userId: 's', status, createdAt: '2026-11-01T10:00:00Z' });

beforeEach(() => {
  jest.resetAllMocks();
  refreshSession.mockResolvedValue(undefined);
  mockAuth.mockReturnValue({ user: { status: 'signedIn' }, refreshSession });
});

describe('useOrganizerStatus (AC-8, AC-10)', () => {
  it('404 ORGANIZER_REQUEST_NOT_FOUND -> none', async () => {
    mockMe.mockResolvedValue(viewer);
    mockReq.mockRejectedValue(new ApiError(404, 'ORGANIZER_REQUEST_NOT_FOUND', 'nf'));
    const { result } = await renderHook(() => useOrganizerStatus());
    await waitFor(() => expect(result.current.state).toEqual({ kind: 'none' }));
  });

  it('pending carries createdAt', async () => {
    mockMe.mockResolvedValue(viewer);
    mockReq.mockResolvedValue(request('pending'));
    const { result } = await renderHook(() => useOrganizerStatus());
    await waitFor(() =>
      expect(result.current.state).toEqual({ kind: 'pending', createdAt: '2026-11-01T10:00:00Z' }),
    );
    expect(refreshSession).not.toHaveBeenCalled();
  });

  it('rejected', async () => {
    mockMe.mockResolvedValue(viewer);
    mockReq.mockResolvedValue(request('rejected'));
    const { result } = await renderHook(() => useOrganizerStatus());
    await waitFor(() => expect(result.current.state).toEqual({ kind: 'rejected' }));
  });

  it('creator role -> creator without justApproved, no request call', async () => {
    mockMe.mockResolvedValue(creator);
    const { result } = await renderHook(() => useOrganizerStatus());
    await waitFor(() => expect(result.current.state).toEqual({ kind: 'creator', justApproved: false }));
    expect(mockReq).not.toHaveBeenCalled();
    expect(refreshSession).not.toHaveBeenCalled();
  });

  it('approved + viewer -> refreshSession once, then creator justApproved', async () => {
    mockMe.mockResolvedValueOnce(viewer).mockResolvedValue(creator);
    mockReq.mockResolvedValue(request('approved'));
    const { result } = await renderHook(() => useOrganizerStatus());
    await waitFor(() => expect(result.current.state).toEqual({ kind: 'creator', justApproved: true }));
    expect(refreshSession).toHaveBeenCalledTimes(1);
    expect(mockMe).toHaveBeenCalledTimes(3);
  });

  it('approved + still viewer after refresh -> needsRelogin, never a second refresh', async () => {
    mockMe.mockResolvedValue(viewer);
    mockReq.mockResolvedValue(request('approved'));
    const { result, rerender } = await renderHook(() => useOrganizerStatus());
    await waitFor(() => expect(result.current.state).toEqual({ kind: 'needsRelogin' }));
    await rerender({});
    await rerender({});
    expect(result.current.state).toEqual({ kind: 'needsRelogin' });
    expect(refreshSession).toHaveBeenCalledTimes(1);
    expect(mockMe).toHaveBeenCalledTimes(3);
  });

  it('401 from the request -> error unauthorized; other -> error', async () => {
    mockMe.mockResolvedValue(viewer);
    mockReq.mockRejectedValue(new ApiError(401, 'UNAUTHORIZED', 'x'));
    const a = await renderHook(() => useOrganizerStatus());
    await waitFor(() => expect(a.result.current.state).toEqual({ kind: 'error', unauthorized: true }));

    mockReq.mockRejectedValue(new ApiError(500, 'INTERNAL', 'x'));
    const b = await renderHook(() => useOrganizerStatus());
    await waitFor(() => expect(b.result.current.state).toEqual({ kind: 'error', unauthorized: false }));
  });
});
