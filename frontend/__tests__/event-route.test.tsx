import { render, screen } from '@testing-library/react-native';
import EventDetailsRoute from '../app/events/[id]';

let mockAdmin = 'signedOut';
jest.mock('../src/features/auth/AuthProvider', () => ({
  useAuth: () => ({ admin: { status: mockAdmin }, user: { status: 'signedOut' } }),
}));
jest.mock('expo-router', () => ({
  Stack: { Screen: () => null },
  useLocalSearchParams: () => ({ id: 'e1' }),
}));
jest.mock('../src/features/admin/AdminDeleteButton', () => {
  const { Text: T } = require('react-native');
  return { AdminDeleteButton: ({ eventId }: { eventId: string }) => <T>delete-{eventId}</T> };
});
jest.mock('../src/features/details/EventDetailsScreen', () => ({
  EventDetailsScreen: ({
    renderActions,
  }: {
    renderActions?: (e: { id: string; title: string }) => React.ReactNode;
  }) => {
    const { Text: T } = require('react-native');
    return <T>{renderActions ? renderActions({ id: 'e1', title: 'T' }) : 'no-actions'}</T>;
  },
}));

describe('event route', () => {
  it('renders admin actions only with an admin session', async () => {
    mockAdmin = 'signedIn';
    await render(<EventDetailsRoute />);
    expect(screen.getByText('delete-e1')).toBeTruthy();
  });

  it('renders no actions without an admin session', async () => {
    mockAdmin = 'signedOut';
    await render(<EventDetailsRoute />);
    expect(screen.getByText('no-actions')).toBeTruthy();
    expect(screen.queryByText('delete-e1')).toBeNull();
  });
});
