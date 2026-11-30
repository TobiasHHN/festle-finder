export type Health = { status: 'ok' };

export type Me = { sub: string; groups: string[]; issuer: string };

// CONVENTIONS error format: { "error": { "code": "...", "message": "..." } }
export type ApiErrorBody = { error: { code: string; message: string } };

export const EVENT_TYPES = ['party', 'festival', 'concert', 'street_fest', 'club', 'other'] as const;
export type EventType = (typeof EVENT_TYPES)[number];

export type Address = { street: string; zip: string; city: string; country: string };
export type GeoPoint = { lat: number; lng: number };
export type Money = { amount: number; currency: string };
export type Price = Money & { label: string };
export type MenuItem = { name: string; price?: Money };

// Public event shape (GET /events): no organizerId/status.
export type PublicEvent = {
  id: string;
  title: string;
  description?: string;
  type: EventType;
  startsAt: string;
  endsAt?: string;
  address: Address;
  location: GeoPoint;
  prices: Price[];
  menu: MenuItem[];
  imageKeys: string[];
  distanceKm: number;
  createdAt: string;
  updatedAt: string;
};

// Public event details (GET /events/{id}): same as PublicEvent without the search-only distance.
export type EventDetails = Omit<PublicEvent, 'distanceKm'>;

export type EventSearchParams = {
  lat: number;
  lng: number;
  radiusKm?: number;
  from?: string;
  to?: string;
  types?: EventType[];
  city?: string;
  limit?: number;
  cursor?: string;
};

export type Page<T> = { items: T[]; nextCursor: string | null };

// 016 user profile
export type ProfileInput = { firstName: string; lastName: string };
export type Profile = ProfileInput & { id: string; createdAt: string; updatedAt: string };

// 008 organizer request
export type OrganizerRequestStatus = 'pending' | 'approved' | 'rejected';
export type OrganizerRequestInput = { displayName: string; contact: string; note?: string };
export type OrganizerRequest = {
  userId: string;
  displayName: string;
  contact: string;
  note?: string;
  status: OrganizerRequestStatus;
  createdAt: string;
  updatedAt: string;
  decidedBy: string | null;
  decidedAt: string | null;
};

// 004 organizer-side event shapes
export type OrganizerEvent = EventDetails & {
  organizerId: string;
  status: 'published' | 'deleted';
  deletedAt?: string;
};
export type EventInput = {
  title: string;
  description?: string;
  type: EventType;
  startsAt: string;
  endsAt?: string;
  address: Address;
  location: GeoPoint;
  prices: Price[];
  menu: MenuItem[];
};
export type EventUpdate = EventInput & { imageKeys: string[] };

// 007 presigned S3 POST
export type UploadTicket = {
  key: string;
  url: string;
  fields: Record<string, string>;
  expiresAt: string;
};
