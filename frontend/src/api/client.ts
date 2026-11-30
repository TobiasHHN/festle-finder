import { type AppConfig, getConfig } from '../config';
import healthMock from './mocks/health.json';
import adminMeMock from './mocks/admin-me.json';
import meMock from './mocks/me.json';
import { getMockRole } from '../features/auth/mock';
import { searchEventsMock } from './mocks/searchEvents';
import { getEventMock } from './mocks/getEvent';
import * as store from './mocks/store';
import { ApiError } from './errors';
import type {
  ApiErrorBody,
  EventDetails,
  EventInput,
  EventSearchParams,
  EventUpdate,
  Health,
  Me,
  OrganizerEvent,
  OrganizerRequest,
  OrganizerRequestInput,
  OrganizerRequestStatus,
  Page,
  Profile,
  ProfileInput,
  PublicEvent,
  UploadTicket,
} from './types';

export { ApiError };

type TokenProvider = () => string | null | Promise<string | null>;
type ClientConfig = Pick<AppConfig, 'apiUrl' | 'useMocks'>;

let tokenProvider: TokenProvider | null = null;
let adminTokenProvider: TokenProvider | null = null;
let configOverride: ClientConfig | null = null;

export function setTokenProvider(fn: TokenProvider | null): void {
  tokenProvider = fn;
}

export function setAdminTokenProvider(fn: TokenProvider | null): void {
  adminTokenProvider = fn;
}

export function configureClient(cfg: ClientConfig | null): void {
  configOverride = cfg;
}

type Query = Record<string, string | undefined>;

type MockCtx = { query: Query; body: unknown };
type MockRoute = {
  method: string;
  pattern: RegExp;
  handler: (match: RegExpExecArray, ctx: MockCtx) => unknown;
};

const pid = (m: RegExpExecArray): string => decodeURIComponent(m[1]);

const mockRoutes: MockRoute[] = [
  { method: 'GET', pattern: /^\/health$/, handler: () => healthMock },
  {
    method: 'GET',
    pattern: /^\/me$/,
    handler: () => {
      const role = getMockRole();
      if (role === null) return meMock;
      return { ...meMock, groups: role === 'creator' ? ['creator'] : [] };
    },
  },
  { method: 'GET', pattern: /^\/admin\/me$/, handler: () => adminMeMock },
  {
    method: 'GET',
    pattern: /^\/events$/,
    handler: (_m, { query }) => searchEventsMock(query, new Date(), store.getDeletedPublicIds()),
  },
  {
    method: 'GET',
    pattern: /^\/events\/([^/]+)$/,
    handler: (m) => {
      const eid = pid(m);
      const own = store.getOwnEventDetails(eid);
      if (own) return own;
      if (store.getDeletedPublicIds().has(eid))
        throw new ApiError(404, 'EVENT_NOT_FOUND', 'event not found');
      return getEventMock(eid);
    },
  },
  {
    method: 'POST',
    pattern: /^\/events$/,
    handler: (_m, { body }) => store.createOwnEvent(body as EventInput),
  },
  {
    method: 'PUT',
    pattern: /^\/events\/([^/]+)$/,
    handler: (m, { body }) => store.updateOwnEvent(pid(m), body as EventUpdate),
  },
  {
    method: 'DELETE',
    pattern: /^\/events\/([^/]+)$/,
    handler: (m) => store.deleteOwnEvent(pid(m)),
  },
  {
    method: 'GET',
    pattern: /^\/me\/events$/,
    handler: (_m, { query }) => store.listOwnEvents(query),
  },
  { method: 'GET', pattern: /^\/me\/profile$/, handler: () => store.getProfile() },
  {
    method: 'POST',
    pattern: /^\/users$/,
    handler: (_m, { body }) => store.createProfile(body as ProfileInput),
  },
  { method: 'GET', pattern: /^\/me\/organizer-request$/, handler: () => store.getOwnRequest() },
  {
    method: 'POST',
    pattern: /^\/organizer-requests$/,
    handler: (_m, { body }) => store.createOwnRequest(body as OrganizerRequestInput),
  },
  {
    method: 'POST',
    pattern: /^\/uploads$/,
    handler: (_m, { body }) => store.createUpload(body as { contentType: string; size: number }),
  },
  {
    method: 'GET',
    pattern: /^\/admin\/organizer-requests$/,
    handler: (_m, { query }) => store.listAdminRequests(query),
  },
  {
    method: 'POST',
    pattern: /^\/admin\/organizer-requests\/([^/]+)\/approve$/,
    handler: (m) => store.approveRequest(pid(m)),
  },
  {
    method: 'POST',
    pattern: /^\/admin\/organizer-requests\/([^/]+)\/reject$/,
    handler: (m) => store.rejectRequest(pid(m)),
  },
  {
    method: 'DELETE',
    pattern: /^\/admin\/events\/([^/]+)$/,
    handler: (m) => store.adminDeleteEvent(pid(m)),
  },
];

function dispatchMock(method: string, path: string, query: Query, body: unknown): unknown {
  for (const r of mockRoutes) {
    if (r.method !== method) continue;
    const m = r.pattern.exec(path);
    if (m) return r.handler(m, { query, body });
  }
  throw new ApiError(404, 'NOT_FOUND', `no mock for ${method} ${path}`);
}

function isErrorBody(v: unknown): v is ApiErrorBody {
  if (typeof v !== 'object' || v === null) return false;
  const e = (v as { error?: unknown }).error;
  if (typeof e !== 'object' || e === null) return false;
  const { code, message } = e as { code?: unknown; message?: unknown };
  return typeof code === 'string' && typeof message === 'string';
}

async function request<T>(
  method: 'GET' | 'POST' | 'PUT' | 'DELETE',
  path: string,
  opts: { auth?: boolean; query?: Query; body?: unknown } = {},
): Promise<T> {
  const { auth = true, query = {}, body: reqBody } = opts;
  let cfg: ClientConfig;
  try {
    cfg = configOverride ?? getConfig();
  } catch (e) {
    throw new ApiError(0, 'CONFIG_ERROR', e instanceof Error ? e.message : 'Invalid configuration');
  }
  if (cfg.useMocks) {
    return dispatchMock(method, path, query, reqBody) as T;
  }

  const headers: Record<string, string> = { Accept: 'application/json' };
  const provider = path.startsWith('/admin/') ? adminTokenProvider : tokenProvider;
  if (reqBody !== undefined) headers['Content-Type'] = 'application/json';
  const token = auth && provider ? await provider() : null;
  if (token) headers.Authorization = `Bearer ${token}`;

  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) if (v !== undefined && v !== '') sp.set(k, v);
  const qs = sp.toString() ? `?${sp.toString()}` : '';

  let res: Response;
  try {
    res = await fetch(`${cfg.apiUrl}${path}${qs}`, {
      method,
      headers,
      ...(reqBody !== undefined ? { body: JSON.stringify(reqBody) } : {}),
    });
  } catch (e) {
    throw new ApiError(
      0,
      'NETWORK_ERROR',
      e instanceof Error ? e.message : 'Network request failed',
    );
  }

  if (res.ok && res.status === 204) return undefined as T;

  let body: unknown;
  let parsed = true;
  try {
    body = await res.json();
  } catch {
    parsed = false;
  }

  if (res.ok) {
    if (!parsed) return undefined as T; // empty 2xx body
    return body as T;
  }
  if (parsed && isErrorBody(body)) {
    throw new ApiError(res.status, body.error.code, body.error.message);
  }
  throw new ApiError(res.status, 'UNKNOWN', `HTTP ${res.status}`);
}

export function getHealth(): Promise<Health> {
  return request<Health>('GET', '/health');
}

export function getMe(): Promise<Me> {
  return request<Me>('GET', '/me');
}

export function getAdminMe(): Promise<Me> {
  return request<Me>('GET', '/admin/me');
}

export function searchEvents(p: EventSearchParams): Promise<Page<PublicEvent>> {
  const str = (n: number | undefined) => (n === undefined ? undefined : String(n));
  return request<Page<PublicEvent>>('GET', '/events', {
    auth: false,
    query: {
      lat: String(p.lat),
      lng: String(p.lng),
      radiusKm: str(p.radiusKm),
      from: p.from,
      to: p.to,
      type: p.types && p.types.length > 0 ? p.types.join(',') : undefined,
      city: p.city,
      limit: str(p.limit),
      cursor: p.cursor,
    },
  });
}

export function getEvent(id: string): Promise<EventDetails> {
  return request<EventDetails>('GET', `/events/${encodeURIComponent(id)}`, {
    auth: false,
  });
}

const seg = encodeURIComponent;
const str = (n: number | undefined) => (n === undefined ? undefined : String(n));

export function getMyProfile(): Promise<Profile> {
  return request<Profile>('GET', '/me/profile');
}

export function createProfile(input: ProfileInput): Promise<Profile> {
  return request<Profile>('POST', '/users', { body: input });
}

export function getMyOrganizerRequest(): Promise<OrganizerRequest> {
  return request<OrganizerRequest>('GET', '/me/organizer-request');
}

export function createOrganizerRequest(input: OrganizerRequestInput): Promise<OrganizerRequest> {
  return request<OrganizerRequest>('POST', '/organizer-requests', {
    body: input,
  });
}

export function listMyEvents(
  p: { limit?: number; cursor?: string } = {},
): Promise<Page<OrganizerEvent>> {
  return request<Page<OrganizerEvent>>('GET', '/me/events', {
    query: { limit: str(p.limit), cursor: p.cursor },
  });
}

export function createEvent(input: EventInput): Promise<OrganizerEvent> {
  return request<OrganizerEvent>('POST', '/events', { body: input });
}

export function updateEvent(id: string, input: EventUpdate): Promise<OrganizerEvent> {
  return request<OrganizerEvent>('PUT', `/events/${seg(id)}`, { body: input });
}

export function deleteEvent(id: string): Promise<void> {
  return request<void>('DELETE', `/events/${seg(id)}`);
}

export function requestUpload(input: { contentType: string; size: number }): Promise<UploadTicket> {
  return request<UploadTicket>('POST', '/uploads', { body: input });
}

export async function uploadToS3(
  ticket: UploadTicket,
  file: Blob & { name?: string },
): Promise<void> {
  let cfg: ClientConfig;
  try {
    cfg = configOverride ?? getConfig();
  } catch (e) {
    throw new ApiError(0, 'CONFIG_ERROR', e instanceof Error ? e.message : 'Invalid configuration');
  }
  if (cfg.useMocks) return;

  const form = new FormData();
  for (const [k, v] of Object.entries(ticket.fields)) form.append(k, v);
  if (file.name) form.append('file', file, file.name);
  else form.append('file', file);

  let res: Response;
  try {
    res = await fetch(ticket.url, { method: 'POST', body: form });
  } catch (e) {
    throw new ApiError(
      0,
      'NETWORK_ERROR',
      e instanceof Error ? e.message : 'Network request failed',
    );
  }
  if (res.status !== 204) throw new ApiError(res.status, 'UPLOAD_FAILED', `HTTP ${res.status}`);
}

export function listOrganizerRequests(
  p: { status?: OrganizerRequestStatus; limit?: number; cursor?: string } = {},
): Promise<Page<OrganizerRequest>> {
  return request<Page<OrganizerRequest>>('GET', '/admin/organizer-requests', {
    query: { status: p.status, limit: str(p.limit), cursor: p.cursor },
  });
}

export function approveOrganizerRequest(userId: string): Promise<OrganizerRequest> {
  return request<OrganizerRequest>('POST', `/admin/organizer-requests/${seg(userId)}/approve`);
}

export function rejectOrganizerRequest(userId: string): Promise<OrganizerRequest> {
  return request<OrganizerRequest>('POST', `/admin/organizer-requests/${seg(userId)}/reject`);
}

export function adminDeleteEvent(id: string): Promise<void> {
  return request<void>('DELETE', `/admin/events/${seg(id)}`);
}
