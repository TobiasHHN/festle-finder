import { ApiError } from '../errors';
import type {
  EventDetails,
  EventInput,
  EventUpdate,
  OrganizerEvent,
  OrganizerRequest,
  OrganizerRequestInput,
  OrganizerRequestStatus,
  Page,
  Profile,
  ProfileInput,
  UploadTicket,
} from '../types';
import { setMockRole, getMockRole } from '../../features/auth/mock';
import adminMeMock from './admin-me.json';
import adminRequestsSeed from './admin-organizer-requests.json';
import eventsSeed from './events.json';
import meMock from './me.json';
import meEventsSeed from './me-events.json';
import organizerRequestTemplate from './organizer-request.json';
import profileSeed from './profile.json';
import uploadSeed from './upload.json';

const MOCK_SUB: string = meMock.sub;
const MOCK_ADMIN_SUB: string = adminMeMock.sub;

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
const nowIso = (): string => new Date().toISOString();
const notFound = () => new ApiError(404, 'EVENT_NOT_FOUND', 'event not found');

// Crockford base32 alphabet (no I, L, O, U).
const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
let idCounter = 0;
function newUlid(): string {
  idCounter += 1;
  let n = idCounter;
  let suffix = '';
  for (let i = 0; i < 20; i += 1) {
    suffix = CROCKFORD[n % 32] + suffix;
    n = Math.floor(n / 32);
  }
  return `01JMCK${suffix}`;
}

type State = {
  profile: Profile | null;
  ownRequest: OrganizerRequest | null;
  adminRequests: OrganizerRequest[];
  ownEvents: OrganizerEvent[];
  deletedPublicIds: Set<string>;
};

function initialState(): State {
  return {
    profile: null,
    ownRequest: null,
    adminRequests: clone(adminRequestsSeed.items) as OrganizerRequest[],
    ownEvents: clone(meEventsSeed.items) as OrganizerEvent[],
    deletedPublicIds: new Set(),
  };
}

let state: State = initialState();

export function resetMockStore(): void {
  state = initialState();
  idCounter = 0;
}

export function getDeletedPublicIds(): ReadonlySet<string> {
  return state.deletedPublicIds;
}

function paginate<T>(all: T[], limitStr: string | undefined, cursor: string | undefined): Page<T> {
  const lim = Number(limitStr);
  const limit = limitStr && Number.isFinite(lim) ? Math.max(1, Math.min(100, Math.floor(lim))) : 20;
  const off = Number(cursor);
  const offset = cursor && Number.isFinite(off) ? Math.max(0, Math.floor(off)) : 0;
  const items = all.slice(offset, offset + limit);
  const next = offset + limit;
  return { items, nextCursor: next < all.length ? String(next) : null };
}

// ---- profile ----
export function getProfile(): Profile {
  if (!state.profile) throw new ApiError(404, 'PROFILE_NOT_FOUND', 'profile not found');
  return clone(state.profile);
}

export function createProfile(input: ProfileInput): Profile {
  if (!state.profile) {
    const t = nowIso();
    state.profile = {
      ...(profileSeed as Profile),
      id: MOCK_SUB,
      firstName: String(input?.firstName ?? '').trim(),
      lastName: String(input?.lastName ?? '').trim(),
      createdAt: t,
      updatedAt: t,
    };
  }
  return clone(state.profile);
}

// ---- own organizer request ----
export function getOwnRequest(): OrganizerRequest {
  if (!state.ownRequest) {
    throw new ApiError(404, 'ORGANIZER_REQUEST_NOT_FOUND', 'organizer request not found');
  }
  return clone(state.ownRequest);
}

export function createOwnRequest(input: OrganizerRequestInput): OrganizerRequest {
  if (getMockRole() === 'creator')
    throw new ApiError(409, 'ALREADY_APPROVED', 'already an organizer');
  if (state.ownRequest?.status === 'pending') {
    throw new ApiError(409, 'REQUEST_PENDING', 'an organizer request is already pending');
  }
  const t = nowIso();
  const req: OrganizerRequest = {
    ...(organizerRequestTemplate as OrganizerRequest),
    userId: MOCK_SUB,
    displayName: input.displayName,
    contact: input.contact,
    status: 'pending',
    createdAt: t,
    updatedAt: t,
    decidedBy: null,
    decidedAt: null,
  };
  if (input.note !== undefined) req.note = input.note;
  else delete req.note;
  state.ownRequest = req;
  state.adminRequests = state.adminRequests.filter((r) => r.userId !== MOCK_SUB);
  state.adminRequests.push(req);
  return clone(req);
}

// ---- admin ----
export function listAdminRequests(
  query: Record<string, string | undefined>,
): Page<OrganizerRequest> {
  const status = (query.status || 'pending') as OrganizerRequestStatus;
  const matches = state.adminRequests
    .filter((r) => r.status === status)
    .sort((a, b) => (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0));
  return clone(paginate(matches, query.limit, query.cursor));
}

function decide(userId: string, status: 'approved' | 'rejected'): OrganizerRequest {
  const req = state.adminRequests.find((r) => r.userId === userId);
  if (!req) throw new ApiError(404, 'ORGANIZER_REQUEST_NOT_FOUND', 'organizer request not found');
  if (req.status !== 'pending')
    throw new ApiError(409, 'REQUEST_NOT_PENDING', 'request is not pending');
  const t = nowIso();
  req.status = status;
  req.decidedBy = MOCK_ADMIN_SUB;
  req.decidedAt = t;
  req.updatedAt = t;
  if (status === 'approved' && userId === MOCK_SUB) setMockRole('creator');
  return clone(req);
}

export const approveRequest = (userId: string): OrganizerRequest => decide(userId, 'approved');
export const rejectRequest = (userId: string): OrganizerRequest => decide(userId, 'rejected');

export function adminDeleteEvent(id: string): undefined {
  const own = state.ownEvents.find((e) => e.id === id);
  if (own) {
    if (own.status === 'deleted') throw notFound();
    own.status = 'deleted';
    own.deletedAt = nowIso();
    return undefined;
  }
  const isPublic = (eventsSeed.items as { id: string }[]).some((e) => e.id === id);
  if (!isPublic || state.deletedPublicIds.has(id)) throw notFound();
  state.deletedPublicIds.add(id);
  return undefined;
}

// ---- own events ----
export function listOwnEvents(query: Record<string, string | undefined>): Page<OrganizerEvent> {
  const all = [...state.ownEvents].sort((a, b) =>
    a.startsAt < b.startsAt ? -1 : a.startsAt > b.startsAt ? 1 : 0,
  );
  return clone(paginate(all, query.limit, query.cursor));
}

export function createOwnEvent(input: EventInput): OrganizerEvent {
  const t = nowIso();
  const ev: OrganizerEvent = {
    ...clone(input),
    id: newUlid(),
    organizerId: MOCK_SUB,
    status: 'published',
    imageKeys: [],
    createdAt: t,
    updatedAt: t,
  };
  state.ownEvents.push(ev);
  return clone(ev);
}

function findLiveOwn(id: string): OrganizerEvent {
  const ev = state.ownEvents.find((e) => e.id === id && e.status !== 'deleted');
  if (!ev) throw notFound();
  return ev;
}

export function updateOwnEvent(id: string, input: EventUpdate): OrganizerEvent {
  const ev = findLiveOwn(id);
  const { imageKeys, ...fields } = clone(input);
  Object.assign(ev, fields, {
    imageKeys: Array.isArray(imageKeys) ? imageKeys : ev.imageKeys,
    updatedAt: nowIso(),
  });
  return clone(ev);
}

export function deleteOwnEvent(id: string): undefined {
  findLiveOwn(id);
  state.ownEvents = state.ownEvents.filter((e) => e.id !== id);
  return undefined;
}

// Own published event as public details, or null when it is not an own published event.
export function getOwnEventDetails(id: string): EventDetails | null {
  const ev = state.ownEvents.find((e) => e.id === id && e.status === 'published');
  if (!ev) return null;
  const { organizerId: _o, status: _s, deletedAt: _d, ...details } = clone(ev);
  return details;
}

// ---- uploads ----
const EXT: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};

export function createUpload(input: { contentType: string; size: number }): UploadTicket {
  const ext = EXT[input.contentType] ?? 'bin';
  const key = `images/${MOCK_SUB}/${newUlid()}.${ext}`;
  const seed = clone(uploadSeed) as UploadTicket;
  return { ...seed, key, fields: { ...seed.fields, key, 'Content-Type': input.contentType } };
}
