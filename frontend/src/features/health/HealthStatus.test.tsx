import { fireEvent, render, screen } from '@testing-library/react-native';
import { getHealth } from '../../api/client';
import { HealthStatus } from './HealthStatus';

jest.mock('../../api/client', () => ({
  ...jest.requireActual('../../api/client'),
  getHealth: jest.fn(),
}));

const { ApiError } = jest.requireActual('../../api/client');
const mockGetHealth = getHealth as jest.MockedFunction<typeof getHealth>;

beforeEach(() => {
  mockGetHealth.mockReset();
});

describe('HealthStatus', () => {
  it('shows title and loading first, then API erreichbar', async () => {
    let resolve!: (v: Awaited<ReturnType<typeof getHealth>>) => void;
    mockGetHealth.mockReturnValue(new Promise((r) => (resolve = r)));
    await render(<HealthStatus />);
    expect(screen.getByText('Party Radar')).toBeOnTheScreen();
    expect(screen.getByText('Lade …')).toBeOnTheScreen();
    resolve({ status: 'ok' } as Awaited<ReturnType<typeof getHealth>>);
    expect(await screen.findByText('API erreichbar')).toBeOnTheScreen();
  });

  it('shows error code and retry button on failure', async () => {
    mockGetHealth.mockRejectedValue(new ApiError(0, 'NETWORK_ERROR', 'x'));
    await render(<HealthStatus />);
    expect(await screen.findByText('API nicht erreichbar (NETWORK_ERROR)')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Erneut versuchen' })).toBeOnTheScreen();
  });

  it('retries after failure', async () => {
    mockGetHealth
      .mockRejectedValueOnce(new ApiError(0, 'NETWORK_ERROR', 'x'))
      .mockResolvedValueOnce({ status: 'ok' } as Awaited<ReturnType<typeof getHealth>>);
    await render(<HealthStatus />);
    await fireEvent.press(await screen.findByText('Erneut versuchen'));
    expect(await screen.findByText('API erreichbar')).toBeOnTheScreen();
    expect(mockGetHealth).toHaveBeenCalledTimes(2);
  });
});
