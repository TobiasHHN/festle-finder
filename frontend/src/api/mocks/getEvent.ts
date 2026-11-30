import { ApiError } from '../errors';
import type { EventDetails, PublicEvent } from '../types';
import eventsMock from './events.json';

export function getEventMock(id: string): EventDetails {
  const found = (eventsMock.items as unknown as PublicEvent[]).find((e) => e.id === id);
  if (!found) throw new ApiError(404, 'EVENT_NOT_FOUND', 'event not found');
  const { distanceKm: _distanceKm, ...details } = found as PublicEvent;
  return details;
}
