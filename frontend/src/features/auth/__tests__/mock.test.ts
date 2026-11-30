import {
  getMockRole,
  isMockSignedIn,
  mockSignIn,
  mockSignOut,
  mockSubscribe,
  setMockRole,
} from '../mock';

const fetchSpy = jest.fn();

beforeEach(() => {
  fetchSpy.mockReset();
  global.fetch = fetchSpy as unknown as typeof fetch;
  setMockRole(null);
});

describe('mock session (AC-19)', () => {
  it('starts signed out', () => {
    expect(isMockSignedIn('user')).toBe(false);
    expect(isMockSignedIn('admin')).toBe(false);
    expect(getMockRole()).toBeNull();
  });

  it.each([['viewer'], ['creator']] as const)('signIn(%s) signs in the user pool', (role) => {
    mockSignIn(role);
    expect(isMockSignedIn('user')).toBe(true);
    expect(isMockSignedIn('admin')).toBe(false);
    expect(getMockRole()).toBe(role);
    mockSignOut('user');
    expect(isMockSignedIn('user')).toBe(false);
    expect(getMockRole()).toBeNull();
  });

  it('signIn(admin) signs in the admin pool only', () => {
    mockSignIn('admin');
    expect(isMockSignedIn('admin')).toBe(true);
    expect(isMockSignedIn('user')).toBe(false);
    mockSignOut('admin');
    expect(isMockSignedIn('admin')).toBe(false);
  });

  it('notifies subscribers and never calls fetch', () => {
    const l = jest.fn();
    const unsub = mockSubscribe(l);
    mockSignIn('creator');
    mockSignOut('user');
    expect(l).toHaveBeenCalledTimes(2);
    unsub();
    mockSignIn('viewer');
    expect(l).toHaveBeenCalledTimes(2);
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
