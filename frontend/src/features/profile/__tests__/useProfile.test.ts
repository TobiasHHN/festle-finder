import { act, renderHook, waitFor } from '@testing-library/react-native';

import { createProfile, getMyProfile } from '../../../api/client';
import { ApiError } from '../../../api/errors';
import { useProfile } from '../useProfile';

jest.mock('../../../api/client', () => ({ getMyProfile: jest.fn(), createProfile: jest.fn() }));
const mockGet = getMyProfile as jest.Mock;
const mockCreate = createProfile as jest.Mock;
const profile = { id: 'u', firstName: 'Anna', lastName: 'B', createdAt: 't', updatedAt: 't' };

beforeEach(() => jest.resetAllMocks());

describe('useProfile (AC-5)', () => {
  it('404 -> missing', async () => {
    mockGet.mockRejectedValue(new ApiError(404, 'PROFILE_NOT_FOUND', 'x'));
    const { result } = await renderHook(() => useProfile());
    await waitFor(() => expect(result.current.state.status).toBe('missing'));
  });

  it('ready', async () => {
    mockGet.mockResolvedValue(profile);
    const { result } = await renderHook(() => useProfile());
    await waitFor(() => expect(result.current.state).toEqual({ status: 'ready', profile }));
  });

  it('create sets ready, calls once', async () => {
    mockGet.mockRejectedValue(new ApiError(404, 'PROFILE_NOT_FOUND', 'x'));
    mockCreate.mockResolvedValue(profile);
    const { result } = await renderHook(() => useProfile());
    await waitFor(() => expect(result.current.state.status).toBe('missing'));
    await act(async () => {
      await result.current.create({ firstName: 'Anna', lastName: 'B' });
    });
    expect(mockCreate).toHaveBeenCalledTimes(1);
    expect(result.current.state).toEqual({ status: 'ready', profile });
  });

  it('create rethrows ApiError and stays missing', async () => {
    mockGet.mockRejectedValue(new ApiError(404, 'PROFILE_NOT_FOUND', 'x'));
    mockCreate.mockRejectedValue(new ApiError(400, 'VALIDATION', 'bad'));
    const { result } = await renderHook(() => useProfile());
    await waitFor(() => expect(result.current.state.status).toBe('missing'));
    await act(async () => {
      await expect(result.current.create({ firstName: 'A', lastName: 'B' })).rejects.toBeInstanceOf(ApiError);
    });
    expect(result.current.state.status).toBe('missing');
  });

  it('401 -> error unauthorized', async () => {
    mockGet.mockRejectedValue(new ApiError(401, 'UNAUTHORIZED', 'x'));
    const { result } = await renderHook(() => useProfile());
    await waitFor(() => expect(result.current.state).toEqual({ status: 'error', unauthorized: true }));
  });

  it('500 -> error not unauthorized', async () => {
    mockGet.mockRejectedValue(new ApiError(500, 'X', 'x'));
    const { result } = await renderHook(() => useProfile());
    await waitFor(() => expect(result.current.state).toEqual({ status: 'error', unauthorized: false }));
  });
});
