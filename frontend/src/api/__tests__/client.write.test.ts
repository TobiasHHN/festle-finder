import {
  ApiError,
  adminDeleteEvent,
  approveOrganizerRequest,
  configureClient,
  createEvent,
  createOrganizerRequest,
  createProfile,
  deleteEvent,
  getMyOrganizerRequest,
  getMyProfile,
  listMyEvents,
  listOrganizerRequests,
  rejectOrganizerRequest,
  requestUpload,
  setAdminTokenProvider,
  setTokenProvider,
  updateEvent,
} from '../client';
import type { EventInput, EventUpdate } from '../types';

jest.mock('../../config', () => ({ getConfig: jest.fn() }));

const fetchMock = jest.fn();

function res(status: number, body: string): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => JSON.parse(body),
  } as unknown as Response;
}

const BASE = 'https://api.example.com';
type Init = { method: string; headers: Record<string, string>; body?: string };
const call = () => fetchMock.mock.calls[0] as [string, Init];

const input: EventInput = {
  title: 'Fest',
  type: 'party',
  startsAt: '2026-07-18T16:00:00Z',
  address: { street: 's', zip: '1', city: 'c', country: 'DE' },
  location: { lat: 1, lng: 2 },
  prices: [],
  menu: [],
};

beforeEach(() => {
  fetchMock.mockReset();
  global.fetch = fetchMock as unknown as typeof fetch;
  configureClient({ apiUrl: BASE, useMocks: false });
});

afterEach(() => {
  configureClient(null);
  setTokenProvider(null);
  setAdminTokenProvider(null);
});

describe('request with body (AC-1)', () => {
  it('POST sends JSON body and Content-Type', async () => {
    fetchMock.mockResolvedValue(res(201, '{"id":"x"}'));
    await createEvent(input);
    const [url, init] = call();
    expect(url).toBe(`${BASE}/events`);
    expect(init.method).toBe('POST');
    expect(init.headers['Content-Type']).toBe('application/json');
    expect(JSON.parse(init.body as string)).toEqual(input);
  });

  it('requests without body send no body and no Content-Type', async () => {
    fetchMock.mockResolvedValue(res(200, '{}'));
    await getMyProfile();
    const [, init] = call();
    expect(init.body).toBeUndefined();
    expect(init.headers['Content-Type']).toBeUndefined();
  });

  it('204 resolves undefined', async () => {
    fetchMock.mockResolvedValue(res(204, ''));
    await expect(deleteEvent('e1')).resolves.toBeUndefined();
  });

  it('empty 2xx body resolves undefined', async () => {
    fetchMock.mockResolvedValue(res(200, ''));
    await expect(deleteEvent('e1')).resolves.toBeUndefined();
  });

  it('error body maps to ApiError', async () => {
    fetchMock.mockResolvedValue(
      res(409, '{"error":{"code":"REQUEST_PENDING","message":"already pending"}}'),
    );
    const err = await createOrganizerRequest({ displayName: 'a', contact: 'a@b.c' }).catch((e) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err).toMatchObject({ status: 409, code: 'REQUEST_PENDING', message: 'already pending' });
  });

  it('non-JSON error body gives UNKNOWN', async () => {
    fetchMock.mockResolvedValue(res(502, '<html/>'));
    await expect(deleteEvent('e1')).rejects.toMatchObject({ status: 502, code: 'UNKNOWN' });
  });
});

describe('token split (AC-1)', () => {
  it('admin path uses admin token only', async () => {
    setTokenProvider(() => 'user-tok');
    setAdminTokenProvider(() => 'admin-tok');
    fetchMock.mockResolvedValue(res(204, ''));
    await adminDeleteEvent('e1');
    expect(call()[1].headers.Authorization).toBe('Bearer admin-tok');
  });

  it('user path uses user token only', async () => {
    setTokenProvider(() => 'user-tok');
    setAdminTokenProvider(() => 'admin-tok');
    fetchMock.mockResolvedValue(res(204, ''));
    await deleteEvent('e1');
    expect(call()[1].headers.Authorization).toBe('Bearer user-tok');
  });
});

describe('endpoint functions (AC-2)', () => {
  beforeEach(() => fetchMock.mockResolvedValue(res(200, '{"items":[],"nextCursor":null}')));

  it('getMyProfile', async () => {
    await getMyProfile();
    expect(call()[0]).toBe(`${BASE}/me/profile`);
    expect(call()[1].method).toBe('GET');
  });

  it('createProfile', async () => {
    await createProfile({ firstName: 'A', lastName: 'B' });
    expect(call()[0]).toBe(`${BASE}/users`);
    expect(call()[1].method).toBe('POST');
    expect(JSON.parse(call()[1].body as string)).toEqual({ firstName: 'A', lastName: 'B' });
  });

  it('getMyOrganizerRequest', async () => {
    await getMyOrganizerRequest();
    expect(call()[0]).toBe(`${BASE}/me/organizer-request`);
    expect(call()[1].method).toBe('GET');
  });

  it('createOrganizerRequest', async () => {
    await createOrganizerRequest({ displayName: 'X', contact: 'x@y.z', note: 'n' });
    expect(call()[0]).toBe(`${BASE}/organizer-requests`);
    expect(call()[1].method).toBe('POST');
    expect(JSON.parse(call()[1].body as string)).toEqual({
      displayName: 'X',
      contact: 'x@y.z',
      note: 'n',
    });
  });

  it('listMyEvents builds query, skips undefined', async () => {
    await listMyEvents({ limit: 10, cursor: 'c 1' });
    const url = new URL(call()[0]);
    expect(url.pathname).toBe('/me/events');
    expect(url.searchParams.get('limit')).toBe('10');
    expect(url.searchParams.get('cursor')).toBe('c 1');
    fetchMock.mockClear();
    await listMyEvents();
    expect(fetchMock.mock.calls[0][0]).toBe(`${BASE}/me/events`);
  });

  it('updateEvent PUTs encoded id with body', async () => {
    const upd: EventUpdate = { ...input, imageKeys: ['images/u/K.jpg'] };
    await updateEvent('a b', upd);
    expect(call()[0]).toBe(`${BASE}/events/a%20b`);
    expect(call()[1].method).toBe('PUT');
    expect(JSON.parse(call()[1].body as string)).toEqual(upd);
  });

  it('deleteEvent DELETEs encoded id', async () => {
    await deleteEvent('a/b');
    expect(call()[0]).toBe(`${BASE}/events/a%2Fb`);
    expect(call()[1].method).toBe('DELETE');
  });

  it('requestUpload', async () => {
    await requestUpload({ contentType: 'image/png', size: 123 });
    expect(call()[0]).toBe(`${BASE}/uploads`);
    expect(call()[1].method).toBe('POST');
    expect(JSON.parse(call()[1].body as string)).toEqual({ contentType: 'image/png', size: 123 });
  });

  it('listOrganizerRequests with status, limit, cursor', async () => {
    await listOrganizerRequests({ status: 'rejected', limit: 5, cursor: 'zz' });
    const url = new URL(call()[0]);
    expect(url.pathname).toBe('/admin/organizer-requests');
    expect(url.searchParams.get('status')).toBe('rejected');
    expect(url.searchParams.get('limit')).toBe('5');
    expect(url.searchParams.get('cursor')).toBe('zz');
    expect(call()[1].method).toBe('GET');
  });

  it('approve / reject POST without body, encoded userId', async () => {
    await approveOrganizerRequest('u/1');
    expect(call()[0]).toBe(`${BASE}/admin/organizer-requests/u%2F1/approve`);
    expect(call()[1].method).toBe('POST');
    expect(call()[1].body).toBeUndefined();
    fetchMock.mockClear();
    await rejectOrganizerRequest('u1');
    expect(fetchMock.mock.calls[0][0]).toBe(`${BASE}/admin/organizer-requests/u1/reject`);
  });

  it('adminDeleteEvent', async () => {
    await adminDeleteEvent('e1');
    expect(call()[0]).toBe(`${BASE}/admin/events/e1`);
    expect(call()[1].method).toBe('DELETE');
  });
});
