import { act, renderHook } from '@testing-library/react-native';
import { searchEvents } from '../../../api/client';
import type { Page, PublicEvent } from '../../../api/types';
import { startOfTodayIso } from '../dateRange';
import { useEventSearch } from '../useEventSearch';

jest.mock('../../../api/client', () => ({ searchEvents: jest.fn() }));

const mockSearch = searchEvents as jest.MockedFunction<typeof searchEvents>;
const ev = (id: string) => ({ id, title: id }) as unknown as PublicEvent;
const page = (ids: string[], nextCursor: string | null = null): Page<PublicEvent> => ({
  items: ids.map(ev),
  nextCursor,
});
const C = { lat: 47.66, lng: 9.17 };
const flush = () => act(async () => {});

beforeEach(() => {
  jest.useFakeTimers();
  jest.setSystemTime(new Date(2026, 5, 10, 15, 0, 0));
  mockSearch.mockReset();
  mockSearch.mockResolvedValue(page(['a']));
});
afterEach(() => {
  jest.useRealTimers();
});

async function setup() {
  const hook = await renderHook(() => useEventSearch(C));
  await flush();
  return hook;
}
const lastParams = () => mockSearch.mock.calls[mockSearch.mock.calls.length - 1][0];

describe('useEventSearch', () => {
  it('does nothing without an initial center', async () => {
    await renderHook(() => useEventSearch(null));
    await flush();
    expect(mockSearch).not.toHaveBeenCalled();
  });

  it('runs the initial search with defaults', async () => {
    const { result } = await setup();
    expect(mockSearch).toHaveBeenCalledTimes(1);
    expect(mockSearch).toHaveBeenCalledWith({
      lat: C.lat,
      lng: C.lng,
      radiusKm: 25,
      from: startOfTodayIso(new Date()),
    });
    expect(result.current.status).toBe('ready');
    expect(result.current.items).toHaveLength(1);
  });

  it('each setter triggers a new first-page search with combined params', async () => {
    const { result } = await setup();

    await act(async () => result.current.setRadius(10));
    expect(lastParams().radiusKm).toBe(10);

    await act(async () => result.current.toggleType('party'));
    expect(lastParams().types).toEqual(['party']);

    await act(async () => result.current.setPreset('today'));
    expect(lastParams().to).toBeDefined();
    expect(result.current.range.preset).toBe('today');

    await act(async () => result.current.setCenter({ lat: 1, lng: 2 }));
    expect(lastParams()).toMatchObject({ lat: 1, lng: 2, radiusKm: 10, types: ['party'] });
    expect(lastParams().cursor).toBeUndefined();

    await act(async () => result.current.setCustomRange('2026-07-01T00:00:00.000Z', '2026-07-02T00:00:00.000Z'));
    expect(lastParams()).toMatchObject({ from: '2026-07-01T00:00:00.000Z', to: '2026-07-02T00:00:00.000Z' });
    expect(result.current.range.preset).toBe('custom');

    await act(async () => result.current.toggleType('party'));
    expect(lastParams().types).toBeUndefined();
  });

  it('debounces the city search by 400 ms', async () => {
    const { result } = await setup();
    mockSearch.mockClear();
    await act(async () => result.current.setCity('K'));
    await act(async () => result.current.setCity('Ko'));
    await act(async () => result.current.setCity('  Kon  '));
    expect(result.current.city).toBe('  Kon  ');
    await act(async () => {
      jest.advanceTimersByTime(399);
    });
    expect(mockSearch).not.toHaveBeenCalled();
    await act(async () => {
      jest.advanceTimersByTime(1);
    });
    expect(mockSearch).toHaveBeenCalledTimes(1);
    expect(lastParams().city).toBe('Kon');
  });

  it('loadMore appends with the cursor and is a no-op without one', async () => {
    mockSearch.mockResolvedValueOnce(page(['a'], 'c1'));
    const { result } = await setup();
    expect(result.current.nextCursor).toBe('c1');
    mockSearch.mockResolvedValueOnce(page(['b'], null));
    await act(async () => result.current.loadMore());
    expect(lastParams().cursor).toBe('c1');
    expect(result.current.items.map((i) => i.id)).toEqual(['a', 'b']);
    expect(result.current.nextCursor).toBeNull();
    mockSearch.mockClear();
    await act(async () => result.current.loadMore());
    expect(mockSearch).not.toHaveBeenCalled();
  });

  it('ignores stale responses', async () => {
    let resolveFirst!: (p: Page<PublicEvent>) => void;
    mockSearch.mockReset();
    mockSearch.mockImplementationOnce(() => new Promise((r) => (resolveFirst = r)));
    const { result } = await renderHook(() => useEventSearch(C));
    await flush();
    mockSearch.mockResolvedValueOnce(page(['new']));
    await act(async () => result.current.setRadius(5));
    expect(result.current.items.map((i) => i.id)).toEqual(['new']);
    await act(async () => resolveFirst(page(['old'])));
    expect(result.current.items.map((i) => i.id)).toEqual(['new']);
  });

  it('shows an error and retry succeeds', async () => {
    mockSearch.mockReset();
    mockSearch.mockRejectedValueOnce(new Error('boom'));
    const { result } = await renderHook(() => useEventSearch(C));
    await flush();
    expect(result.current.status).toBe('error');
    expect(result.current.error).toBe('boom');
    mockSearch.mockResolvedValueOnce(page(['ok']));
    await act(async () => result.current.retry());
    expect(result.current.status).toBe('ready');
    expect(result.current.items.map((i) => i.id)).toEqual(['ok']);
  });
});
