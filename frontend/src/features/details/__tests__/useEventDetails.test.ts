import { act, renderHook } from '@testing-library/react-native';
import { getEvent } from '../../../api/client';
import { ApiError } from '../../../api/errors';
import type { EventDetails } from '../../../api/types';
import { useEventDetails } from '../useEventDetails';

jest.mock('../../../api/client', () => ({ getEvent: jest.fn() }));

const mockGet = getEvent as jest.MockedFunction<typeof getEvent>;
const ev = (id: string) => ({ id, title: id }) as unknown as EventDetails;
const flush = () => act(async () => {});

beforeEach(() => mockGet.mockReset());

describe('useEventDetails', () => {
  it('goes loading -> ready', async () => {
    let resolve!: (e: EventDetails) => void;
    mockGet.mockImplementation(() => new Promise((r) => (resolve = r)));
    const { result } = await renderHook(() => useEventDetails('a'));
    expect(result.current.status).toBe('loading');
    await act(async () => resolve(ev('a')));
    expect(result.current).toMatchObject({ status: 'ready', event: { id: 'a' } });
    expect(mockGet).toHaveBeenCalledWith('a');
  });

  it.each([404, 400])('maps ApiError %i to notFound', async (status) => {
    mockGet.mockRejectedValue(new ApiError(status, 'x', 'nope'));
    const { result } = await renderHook(() => useEventDetails('a'));
    await flush();
    expect(result.current.status).toBe('notFound');
  });

  it.each([
    ['500', () => new ApiError(500, 'internal', 'boom')],
    ['network', () => new TypeError('Network request failed')],
  ])('maps %s failure to error and retry refetches', async (_n, mk) => {
    mockGet.mockRejectedValueOnce(mk());
    const { result } = await renderHook(() => useEventDetails('a'));
    await flush();
    expect(result.current.status).toBe('error');
    expect(result.current).toHaveProperty('message');

    mockGet.mockResolvedValueOnce(ev('a'));
    await act(async () => result.current.retry());
    expect(mockGet).toHaveBeenCalledTimes(2);
    expect(result.current.status).toBe('ready');
  });

  it('ignores a stale response after the id changes', async () => {
    let resolveA!: (e: EventDetails) => void;
    mockGet.mockImplementationOnce(() => new Promise((r) => (resolveA = r)));
    mockGet.mockResolvedValueOnce(ev('b'));
    const { result, rerender } = await renderHook(({ id }: { id: string }) => useEventDetails(id), {
      initialProps: { id: 'a' },
    });
    await rerender({ id: 'b' });
    await flush();
    expect(result.current).toMatchObject({ status: 'ready', event: { id: 'b' } });
    await act(async () => resolveA(ev('a')));
    expect(result.current).toMatchObject({ status: 'ready', event: { id: 'b' } });
  });
});
