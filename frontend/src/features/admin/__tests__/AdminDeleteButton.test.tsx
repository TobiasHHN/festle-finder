import { fireEvent, render, screen } from '@testing-library/react-native';
import { ApiError } from '../../../api/errors';
import { AdminDeleteButton } from '../AdminDeleteButton';

const mockDelete = jest.fn();
jest.mock('../../../api/client', () => ({
  adminDeleteEvent: (id: string) => mockDelete(id),
}));
const mockReplace = jest.fn();
jest.mock('expo-router', () => ({
  router: { replace: (...a: unknown[]) => mockReplace(...a) },
  useRouter: () => ({ replace: (...a: unknown[]) => mockReplace(...a) }),
}));
jest.mock('../../auth/AuthProvider', () => ({ useAuth: () => ({ signIn: jest.fn() }) }));

beforeEach(() => {
  jest.clearAllMocks();
});

async function openDialog() {
  await render(<AdminDeleteButton eventId="e1" title="Hafenclub" />);
  await fireEvent.press(screen.getByText('Veranstaltung löschen (Admin)'));
}

describe('AdminDeleteButton', () => {
  it('confirm deletes and redirects with notice', async () => {
    mockDelete.mockResolvedValue(undefined);
    await openDialog();
    expect(screen.getByText('Veranstaltung löschen?')).toBeTruthy();
    expect(screen.getByText('Veranstaltung „Hafenclub“ für alle Nutzer entfernen?')).toBeTruthy();
    await fireEvent.press(screen.getByText('Löschen'));
    await screen.findByText('Veranstaltung löschen (Admin)');
    expect(mockDelete).toHaveBeenCalledWith('e1');
    expect(mockReplace).toHaveBeenCalledWith('/?notice=event-deleted');
  });

  it('cancel sends nothing', async () => {
    await openDialog();
    await fireEvent.press(screen.getByText('Abbrechen'));
    expect(mockDelete).not.toHaveBeenCalled();
    expect(mockReplace).not.toHaveBeenCalled();
  });

  it('404 shows not-exists notice', async () => {
    mockDelete.mockRejectedValue(new ApiError(404, 'not_found', 'x'));
    await openDialog();
    await fireEvent.press(screen.getByText('Löschen'));
    expect(await screen.findByText('Die Veranstaltung existiert nicht mehr')).toBeTruthy();
    expect(mockReplace).not.toHaveBeenCalled();
  });

  it('401 shows session expired', async () => {
    mockDelete.mockRejectedValue(new ApiError(401, 'unauthorized', 'x'));
    await openDialog();
    await fireEvent.press(screen.getByText('Löschen'));
    expect(await screen.findByText('Sitzung abgelaufen')).toBeTruthy();
  });

  it('other error shows generic notice', async () => {
    mockDelete.mockRejectedValue(new ApiError(500, 'internal', 'x'));
    await openDialog();
    await fireEvent.press(screen.getByText('Löschen'));
    expect(
      await screen.findByText('Löschen fehlgeschlagen. Bitte erneut versuchen.'),
    ).toBeTruthy();
  });

  it('is busy while deleting and prevents a second call', async () => {
    let resolve!: () => void;
    mockDelete.mockReturnValue(new Promise<void>((r) => (resolve = r)));
    await openDialog();
    await fireEvent.press(screen.getByText('Löschen'));
    await fireEvent.press(screen.getByText('Abbrechen'));
    expect(mockDelete).toHaveBeenCalledTimes(1);
    expect(mockReplace).not.toHaveBeenCalled();
    resolve();
    await screen.findByText('Veranstaltung löschen (Admin)');
    expect(mockReplace).toHaveBeenCalledTimes(1);
  });
});
