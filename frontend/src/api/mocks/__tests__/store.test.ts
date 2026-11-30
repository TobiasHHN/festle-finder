import {
  ApiError,
  adminDeleteEvent,
  approveOrganizerRequest,
  configureClient,
  createEvent,
  createOrganizerRequest,
  createProfile,
  deleteEvent,
  getEvent,
  getMe,
  getMyOrganizerRequest,
  getMyProfile,
  listMyEvents,
  listOrganizerRequests,
  rejectOrganizerRequest,
  requestUpload,
  searchEvents,
  updateEvent,
  uploadToS3,
} from '../../client';
import { resetMockStore } from '../store';
import { setMockRole } from '../../../features/auth/mock';
import type { EventInput } from '../../types';

const fetchMock = jest.fn();
const PUBLIC_ID = '01JH8K3M5Q7R9T1V2W4X6Y8Z0A'; // Sommerfest am Bodensee (events.json)
const ULID = /^[0-9A-HJKMNP-TV-Z]{26}$/;

const input: EventInput = {
  title: 'Testparty',
  type: 'party',
  startsAt: '2027-01-01T20:00:00Z',
  address: { street: 'A 1', zip: '78462', city: 'Konstanz', country: 'DE' },
  location: { lat: 47.66, lng: 9.17 },
  prices: [],
  menu: [],
};

async function code(p: Promise<unknown>): Promise<[number, string]> {
  try {
    await p;
  } catch (e) {
    expect(e).toBeInstanceOf(ApiError);
    const err = e as ApiError;
    return [err.status, err.code];
  }
  throw new Error('expected rejection');
}

beforeEach(() => {
  configureClient({ apiUrl: 'x', useMocks: true });
  resetMockStore();
  setMockRole(null);
  fetchMock.mockReset();
  global.fetch = fetchMock as unknown as typeof fetch;
});

afterEach(() => {
  expect(fetchMock).not.toHaveBeenCalled();
  configureClient(null);
  setMockRole(null);
});

describe('mock store: profile', () => {
  it('404 until created, then returns trimmed names and is not overwritten', async () => {
    expect(await code(getMyProfile())).toEqual([404, 'PROFILE_NOT_FOUND']);
    const p = await createProfile({ firstName: ' Max ', lastName: ' Muster ' });
    expect(p.firstName).toBe('Max');
    expect(p.lastName).toBe('Muster');
    expect(p.id).toBe((await getMe()).sub);
    const again = await createProfile({ firstName: 'Other', lastName: 'Name' });
    expect(again.firstName).toBe('Max');
    expect((await getMyProfile()).lastName).toBe('Muster');
  });
});

describe('mock store: organizer request', () => {
  it('404 until created; creation adds to admin pending list', async () => {
    expect(await code(getMyOrganizerRequest())).toEqual([404, 'ORGANIZER_REQUEST_NOT_FOUND']);
    const r = await createOrganizerRequest({ displayName: 'Meine Crew', contact: 'a@b.example' });
    expect(r).toMatchObject({ displayName: 'Meine Crew', status: 'pending', decidedBy: null });
    expect((await getMyOrganizerRequest()).displayName).toBe('Meine Crew');
    const admin = await listOrganizerRequests();
    expect(admin.items.some((i) => i.userId === r.userId)).toBe(true);
  });

  it('409 REQUEST_PENDING on second post; 409 ALREADY_APPROVED for creator', async () => {
    await createOrganizerRequest({ displayName: 'A', contact: 'c' });
    expect(await code(createOrganizerRequest({ displayName: 'A', contact: 'c' }))).toEqual([
      409,
      'REQUEST_PENDING',
    ]);
    resetMockStore();
    setMockRole('creator');
    expect(await code(createOrganizerRequest({ displayName: 'A', contact: 'c' }))).toEqual([
      409,
      'ALREADY_APPROVED',
    ]);
  });

  it('after rejection a new pending request is possible', async () => {
    const r = await createOrganizerRequest({ displayName: 'A', contact: 'c' });
    await rejectOrganizerRequest(r.userId);
    expect((await getMyOrganizerRequest()).status).toBe('rejected');
    const r2 = await createOrganizerRequest({ displayName: 'B', contact: 'c' });
    expect(r2.status).toBe('pending');
    expect((await getMyOrganizerRequest()).displayName).toBe('B');
  });

  it('approving the own request makes /me return creator', async () => {
    setMockRole('viewer');
    expect((await getMe()).groups).toEqual([]);
    const r = await createOrganizerRequest({ displayName: 'A', contact: 'c' });
    const done = await approveOrganizerRequest(r.userId);
    expect(done.status).toBe('approved');
    expect((await getMe()).groups).toEqual(['creator']);
    expect((await getMyOrganizerRequest()).status).toBe('approved');
  });
});

describe('mock store: admin requests', () => {
  it('lists pending oldest first, paginates, filters by status', async () => {
    const p1 = await listOrganizerRequests({ limit: 2 });
    expect(p1.items).toHaveLength(2);
    expect(p1.items[0].createdAt <= p1.items[1].createdAt).toBe(true);
    expect(p1.nextCursor).not.toBeNull();
    const p2 = await listOrganizerRequests({ limit: 2, cursor: p1.nextCursor ?? undefined });
    expect(p2.items).toHaveLength(1);
    expect(p2.nextCursor).toBeNull();
    expect((await listOrganizerRequests({ status: 'approved' })).items).toEqual([]);
  });

  it('approve/reject set decision fields; errors 404 and 409', async () => {
    const first = (await listOrganizerRequests()).items[0];
    const a = await approveOrganizerRequest(first.userId);
    expect(a).toMatchObject({ status: 'approved', decidedBy: 'mock-admin-sub' });
    expect(a.decidedAt).not.toBeNull();
    expect(await code(rejectOrganizerRequest(first.userId))).toEqual([409, 'REQUEST_NOT_PENDING']);
    expect(await code(approveOrganizerRequest('nope'))).toEqual([
      404,
      'ORGANIZER_REQUEST_NOT_FOUND',
    ]);
    expect((await listOrganizerRequests({ status: 'approved' })).items).toHaveLength(1);
    expect((await listOrganizerRequests()).items.some((i) => i.userId === first.userId)).toBe(
      false,
    );
  });
});

describe('mock store: own events', () => {
  it('lists own events sorted by startsAt asc and paginates', async () => {
    const all = await listMyEvents();
    const starts = all.items.map((e) => e.startsAt);
    expect([...starts].sort()).toEqual(starts);
    const p1 = await listMyEvents({ limit: 1 });
    expect(p1.items).toHaveLength(1);
    if (all.items.length > 1) expect(p1.nextCursor).not.toBeNull();
  });

  it('create -> list -> update -> public detail -> delete', async () => {
    const ev = await createEvent(input);
    expect(ev.id).toMatch(ULID);
    expect(ev).toMatchObject({ status: 'published', imageKeys: [], organizerId: 'mock-sub' });
    expect((await listMyEvents({ limit: 100 })).items.some((e) => e.id === ev.id)).toBe(true);

    const upd = await updateEvent(ev.id, { ...input, title: 'Neu', imageKeys: ['images/x/y.png'] });
    expect(upd).toMatchObject({ title: 'Neu', imageKeys: ['images/x/y.png'] });
    const kept = await updateEvent(ev.id, {
      ...input,
      imageKeys: undefined as unknown as string[],
    });
    expect(kept.imageKeys).toEqual(['images/x/y.png']);

    const pub = await getEvent(ev.id);
    expect(pub.title).toBe('Testparty');
    expect(pub).not.toHaveProperty('organizerId');
    expect(pub).not.toHaveProperty('status');

    await expect(deleteEvent(ev.id)).resolves.toBeUndefined();
    expect(await code(getEvent(ev.id))).toEqual([404, 'EVENT_NOT_FOUND']);
    expect(await code(deleteEvent(ev.id))).toEqual([404, 'EVENT_NOT_FOUND']);
    expect(await code(updateEvent(ev.id, { ...input, imageKeys: [] }))).toEqual([
      404,
      'EVENT_NOT_FOUND',
    ]);
  });

  it('generates distinct ids', async () => {
    const a = await createEvent(input);
    const b = await createEvent(input);
    expect(a.id).not.toBe(b.id);
  });
});

describe('mock store: admin delete', () => {
  it('removes a public event from search and detail; second delete 404', async () => {
    const q = { lat: 47.6603, lng: 9.1758, radiusKm: 100 };
    expect((await searchEvents(q)).items.some((e) => e.id === PUBLIC_ID)).toBe(true);
    await expect(adminDeleteEvent(PUBLIC_ID)).resolves.toBeUndefined();
    expect((await searchEvents(q)).items.some((e) => e.id === PUBLIC_ID)).toBe(false);
    expect(await code(getEvent(PUBLIC_ID))).toEqual([404, 'EVENT_NOT_FOUND']);
    expect(await code(adminDeleteEvent(PUBLIC_ID))).toEqual([404, 'EVENT_NOT_FOUND']);
  });

  it('marks an own event deleted; unknown id 404', async () => {
    const ev = await createEvent(input);
    await adminDeleteEvent(ev.id);
    const listed = (await listMyEvents({ limit: 100 })).items.find((e) => e.id === ev.id);
    expect(listed).toMatchObject({ status: 'deleted' });
    expect(listed?.deletedAt).toBeDefined();
    expect(await code(deleteEvent(ev.id))).toEqual([404, 'EVENT_NOT_FOUND']);
    expect(await code(getEvent(ev.id))).toEqual([404, 'EVENT_NOT_FOUND']);
    expect(await code(adminDeleteEvent('01JZZZZZZZZZZZZZZZZZZZZZZZ'))).toEqual([
      404,
      'EVENT_NOT_FOUND',
    ]);
  });
});

describe('mock store: uploads and dispatch', () => {
  it('returns a fresh key per call with matching content type', async () => {
    const a = await requestUpload({ contentType: 'image/png', size: 10 });
    const b = await requestUpload({ contentType: 'image/jpeg', size: 10 });
    expect(a.key).not.toBe(b.key);
    expect(a.key).toMatch(/^images\/mock-sub\/[0-9A-HJKMNP-TV-Z]{26}\.png$/);
    expect(b.key.endsWith('.jpg')).toBe(true);
    expect(a.fields.key).toBe(a.key);
    expect(a.fields['Content-Type']).toBe('image/png');
    await expect(uploadToS3(a, new Blob(['x']))).resolves.toBeUndefined();
  });

  it('keeps /health-style routes and /events search working', async () => {
    expect((await searchEvents({ lat: 47.6603, lng: 9.1758 })).items.length).toBeGreaterThan(0);
    expect((await getMe()).sub).toBe('mock-sub');
  });
});

describe('mock store: deleted own events in list', () => {
  it('includes the seeded admin-deleted event with status and deletedAt', async () => {
    const items = (await listMyEvents({ limit: 100 })).items;
    const deleted = items.filter((e) => e.status === 'deleted');
    expect(deleted.length).toBeGreaterThan(0);
    expect(deleted.every((e) => typeof e.deletedAt === 'string')).toBe(true);
  });
});
