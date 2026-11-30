import {
  ApiError,
  configureClient,
  getAdminMe,
  getEvent,
  getHealth,
  getMe,
  searchEvents,
  setAdminTokenProvider,
  setTokenProvider,
} from './client';
import adminMeMock from './mocks/admin-me.json';
import { setMockRole } from '../features/auth/mock';
import healthMock from './mocks/health.json';
import meMock from './mocks/me.json';
import { getConfig } from '../config';

jest.mock('../config', () => ({ getConfig: jest.fn() }));

const fetchMock = jest.fn();

function res(status: number, body: string): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => JSON.parse(body),
  } as unknown as Response;
}

function lastHeaders(): Record<string, string> {
  return fetchMock.mock.calls[0][1].headers;
}

beforeEach(() => {
  fetchMock.mockReset();
  global.fetch = fetchMock as unknown as typeof fetch;
  configureClient({ apiUrl: 'https://api.example.com', useMocks: false });
});

afterEach(() => {
  configureClient(null);
  setTokenProvider(null);
  setAdminTokenProvider(null);
  setMockRole(null);
});

describe('request basics (AC-4)', () => {
  it('composes URL, GET and Accept header, returns typed body', async () => {
    fetchMock.mockResolvedValue(res(200, '{"status":"ok"}'));
    await expect(getHealth()).resolves.toEqual({ status: 'ok' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe('https://api.example.com/health');
    expect(fetchMock.mock.calls[0][1].method).toBe('GET');
    expect(lastHeaders().Accept).toBe('application/json');
  });

  it('getMe hits /me', async () => {
    const me = { sub: 's', groups: ['viewer'], issuer: 'i' };
    fetchMock.mockResolvedValue(res(200, JSON.stringify(me)));
    await expect(getMe()).resolves.toEqual(me);
    expect(fetchMock.mock.calls[0][0]).toBe('https://api.example.com/me');
  });

  it('maps error body to ApiError', async () => {
    fetchMock.mockResolvedValue(
      res(404, '{"error":{"code":"NOT_FOUND","message":"no such thing"}}'),
    );
    const err = await getMe().catch((e) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err).toMatchObject({ status: 404, code: 'NOT_FOUND', message: 'no such thing' });
  });

  it('non-JSON body gives UNKNOWN', async () => {
    fetchMock.mockResolvedValue(res(500, '<html>boom</html>'));
    const err = await getHealth().catch((e) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err).toMatchObject({ status: 500, code: 'UNKNOWN', message: 'HTTP 500' });
  });

  it('JSON with wrong shape gives UNKNOWN', async () => {
    fetchMock.mockResolvedValue(res(400, '{"error":"bad"}'));
    const err = await getHealth().catch((e) => e);
    expect(err).toMatchObject({ status: 400, code: 'UNKNOWN' });
  });

  it('fetch rejection gives NETWORK_ERROR with status 0', async () => {
    fetchMock.mockRejectedValue(new TypeError('Failed to fetch'));
    const err = await getHealth().catch((e) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err).toMatchObject({ status: 0, code: 'NETWORK_ERROR' });
  });
});

describe('token provider (AC-5)', () => {
  it('sync provider adds Bearer header', async () => {
    fetchMock.mockResolvedValue(res(200, '{"status":"ok"}'));
    setTokenProvider(() => 'abc');
    await getHealth();
    expect(lastHeaders().Authorization).toBe('Bearer abc');
  });

  it('async provider adds Bearer header', async () => {
    fetchMock.mockResolvedValue(res(200, '{"status":"ok"}'));
    setTokenProvider(async () => 'xyz');
    await getHealth();
    expect(lastHeaders().Authorization).toBe('Bearer xyz');
  });

  it('no provider: no Authorization header', async () => {
    fetchMock.mockResolvedValue(res(200, '{"status":"ok"}'));
    await getHealth();
    expect(lastHeaders().Authorization).toBeUndefined();
  });

  it('null token or null provider: no Authorization header', async () => {
    fetchMock.mockResolvedValue(res(200, '{"status":"ok"}'));
    setTokenProvider(() => null);
    await getHealth();
    expect(lastHeaders().Authorization).toBeUndefined();
    fetchMock.mockClear();
    setTokenProvider(() => 'abc');
    setTokenProvider(null);
    await getHealth();
    expect(lastHeaders().Authorization).toBeUndefined();
  });
});

describe('mock mode (AC-6)', () => {
  it('returns JSON files and never calls fetch', async () => {
    configureClient({ apiUrl: '', useMocks: true });
    await expect(getHealth()).resolves.toEqual(healthMock);
    await expect(getMe()).resolves.toEqual(meMock);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('/me mock follows the mock role; /admin/me returns the admin mock', async () => {
    configureClient({ apiUrl: '', useMocks: true });
    setMockRole('creator');
    await expect(getMe()).resolves.toMatchObject({ groups: ['creator'] });
    setMockRole('viewer');
    await expect(getMe()).resolves.toMatchObject({ groups: [] });
    await expect(getAdminMe()).resolves.toEqual(adminMeMock);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('admin token provider (AC-13, AC-18)', () => {
  it('/admin/me uses the admin token and never the user token', async () => {
    fetchMock.mockResolvedValue(res(200, '{"sub":"a","groups":[],"issuer":"i"}'));
    setTokenProvider(() => 'user-tok');
    setAdminTokenProvider(async () => 'admin-tok');
    await getAdminMe();
    expect(fetchMock.mock.calls[0][0]).toBe('https://api.example.com/admin/me');
    expect(lastHeaders().Authorization).toBe('Bearer admin-tok');
  });

  it('/me uses the user token and never the admin token', async () => {
    fetchMock.mockResolvedValue(res(200, '{"sub":"a","groups":[],"issuer":"i"}'));
    setTokenProvider(() => 'user-tok');
    setAdminTokenProvider(() => 'admin-tok');
    await getMe();
    expect(lastHeaders().Authorization).toBe('Bearer user-tok');
  });

  it('admin path without admin provider sends no Authorization even if user token exists', async () => {
    fetchMock.mockResolvedValue(res(200, '{"sub":"a","groups":[],"issuer":"i"}'));
    setTokenProvider(() => 'user-tok');
    await getAdminMe();
    expect(lastHeaders().Authorization).toBeUndefined();
  });
});

describe('searchEvents (005 AC-16)', () => {
  const page = '{"items":[],"nextCursor":null}';

  it('builds an encoded query string and skips undefined/empty values', async () => {
    fetchMock.mockResolvedValue(res(200, page));
    await searchEvents({
      lat: 47.66,
      lng: 9.17,
      radiusKm: 10,
      types: ['party', 'club'],
      city: 'Bad Säckingen',
      limit: 5,
      from: undefined,
    });
    const url = new URL(fetchMock.mock.calls[0][0]);
    expect(url.origin + url.pathname).toBe('https://api.example.com/events');
    expect(url.searchParams.get('lat')).toBe('47.66');
    expect(url.searchParams.get('lng')).toBe('9.17');
    expect(url.searchParams.get('radiusKm')).toBe('10');
    expect(url.searchParams.get('type')).toBe('party,club');
    expect(url.searchParams.get('city')).toBe('Bad Säckingen');
    expect(url.searchParams.get('limit')).toBe('5');
    expect(url.searchParams.has('from')).toBe(false);
    expect(url.searchParams.has('cursor')).toBe(false);
  });

  it('never sends Authorization, even with a token provider', async () => {
    fetchMock.mockResolvedValue(res(200, page));
    setTokenProvider(() => 'user-tok');
    await searchEvents({ lat: 1, lng: 2 });
    expect(lastHeaders().Authorization).toBeUndefined();
  });

  it('existing routes still send the token', async () => {
    fetchMock.mockResolvedValue(res(200, '{"sub":"a","groups":[],"issuer":"i"}'));
    setTokenProvider(() => 'user-tok');
    await getMe();
    expect(lastHeaders().Authorization).toBe('Bearer user-tok');
    expect(fetchMock.mock.calls[0][0]).toBe('https://api.example.com/me');
  });

  it('mock mode returns the filtered mock page without fetch', async () => {
    configureClient({ apiUrl: '', useMocks: true });
    const r = await searchEvents({ lat: 47.6603, lng: 9.1758, types: ['club'], radiusKm: 50 });
    expect(r.items.map((e) => e.type)).toEqual(['club']);
    expect(r.nextCursor).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('config errors (AC-3)', () => {
  it('maps a getConfig failure to ApiError CONFIG_ERROR without calling fetch', async () => {
    configureClient(null);
    (getConfig as jest.Mock).mockImplementation(() => {
      throw new Error('Missing required environment variable EXPO_PUBLIC_API_URL');
    });
    const err = await getHealth().catch((e) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err.code).toBe('CONFIG_ERROR');
    expect(err.message).toContain('EXPO_PUBLIC_API_URL');
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('getEvent (006 AC-2, AC-10)', () => {
  it('GETs /events/<id> without Authorization even with a token provider', async () => {
    setTokenProvider(() => 'tok');
    fetchMock.mockResolvedValue(res(200, '{"id":"a b"}'));
    await getEvent('a b');
    expect(fetchMock.mock.calls[0][0]).toBe('https://api.example.com/events/a%20b');
    expect(lastHeaders().Authorization).toBeUndefined();
  });

  it('maps 404 body to ApiError EVENT_NOT_FOUND', async () => {
    fetchMock.mockResolvedValue(
      res(404, '{"error":{"code":"EVENT_NOT_FOUND","message":"event not found"}}'),
    );
    await expect(getEvent('x')).rejects.toMatchObject({
      status: 404,
      code: 'EVENT_NOT_FOUND',
    });
  });

  it('mock mode: known id resolves without distanceKm, unknown rejects 404', async () => {
    configureClient({ apiUrl: 'https://api.example.com', useMocks: true });
    const page = await searchEvents({ lat: 47.66, lng: 9.17 });
    const id = page.items[0].id;
    const d = await getEvent(id);
    expect(d.id).toBe(id);
    expect('distanceKm' in d).toBe(false);
    await expect(getEvent('nope')).rejects.toMatchObject({ status: 404, code: 'EVENT_NOT_FOUND' });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
