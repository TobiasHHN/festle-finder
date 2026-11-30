import { fireEvent, renderRouter, screen } from 'expo-router/testing-library';

jest.mock('../src/api/client', () => ({
  ...jest.requireActual('../src/api/client'),
  getHealth: jest.fn(() => new Promise(() => {})),
}));

describe('routing', () => {
  it('AC-8: unknown path shows not-found screen with link to /', async () => {
    await renderRouter('./app', { initialUrl: '/gibt-es-nicht' });

    expect(screen.getByText('Seite nicht gefunden')).toBeTruthy();
    const link = screen.getByText('Zur Startseite');
    expect(link).toBeTruthy();

    await fireEvent.press(link);

    expect(screen).toHavePathname('/');
    expect(screen.getByText('Party Radar')).toBeTruthy();
    expect(screen.queryByText('Seite nicht gefunden')).toBeNull();
  });

  it('/ renders the home screen, not the not-found screen', async () => {
    await renderRouter('./app', { initialUrl: '/' });

    expect(screen.getByText('Party Radar')).toBeTruthy();
    expect(screen.queryByText('Seite nicht gefunden')).toBeNull();
  });
});
