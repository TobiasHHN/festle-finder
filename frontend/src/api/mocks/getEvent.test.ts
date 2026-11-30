import { ApiError } from '../errors';
import eventsMock from './events.json';
import { getEventMock } from './getEvent';

describe('getEventMock', () => {
  it('returns a known event without distanceKm', () => {
    const id = eventsMock.items[0].id;
    const e = getEventMock(id);
    expect(e.id).toBe(id);
    expect(e.title).toBe(eventsMock.items[0].title);
    expect('distanceKm' in e).toBe(false);
  });

  it('throws ApiError 404 EVENT_NOT_FOUND for unknown id', () => {
    try {
      getEventMock('missing');
      throw new Error('expected throw');
    } catch (e) {
      expect(e).toBeInstanceOf(ApiError);
      expect(e).toMatchObject({ status: 404, code: 'EVENT_NOT_FOUND' });
    }
  });
});
