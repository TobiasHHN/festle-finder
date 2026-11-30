import { render, screen } from '@testing-library/react-native';

jest.mock('leaflet', () => {
  throw new Error('leaflet loaded');
});
jest.mock('react-leaflet', () => {
  throw new Error('react-leaflet loaded');
});

import Map from '../Map';

describe('Map (native placeholder)', () => {
  it('renders the web-only notice without loading leaflet', async () => {
    await render(<Map center={{ lat: 47.66, lng: 9.17 }} radiusKm={25} events={[]} onSearchHere={() => {}} />);
    expect(await screen.findByText('Karte ist nur in der Web-Version verfügbar.')).toBeTruthy();
  });
});
