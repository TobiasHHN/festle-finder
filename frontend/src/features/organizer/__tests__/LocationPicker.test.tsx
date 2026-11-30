import { render, screen } from '@testing-library/react-native';

type Handlers = { click?: (e: { latlng: { lat: number; lng: number } }) => void };
const mockHandlers: Handlers = {};

jest.mock('leaflet', () => ({
  __esModule: true,
  default: { divIcon: () => ({}) },
}));
jest.mock('leaflet/dist/leaflet.css', () => ({}), { virtual: true });
jest.mock('react-leaflet', () => {
  const { View } = require('react-native');
  return {
    MapContainer: ({ children }: { children: React.ReactNode }) => <View>{children}</View>,
    TileLayer: () => null,
    Marker: () => null,
    useMap: () => ({ getCenter: () => ({ lat: 0, lng: 0 }), getZoom: () => 10, setView: () => {} }),
    useMapEvents: (h: Handlers) => {
      Object.assign(mockHandlers, h);
      return null;
    },
  };
});
jest.mock('../../../config', () => ({ getConfig: () => ({ mapTileUrl: 'https://tiles/{z}/{x}/{y}.png' }) }));
jest.mock('../../map/useStartPosition', () => ({
  useStartPosition: () => ({ status: 'ready', center: { lat: 47.66, lng: 9.17 }, source: 'fallback' }),
}));

describe('LocationPicker.web', () => {
  it('reports rounded coordinates on map click', async () => {
    const LocationPicker = require('../LocationPicker.web').default;
    const onChange = jest.fn();
    await render(<LocationPicker value={null} onChange={onChange} />);
    expect(await screen.findByText('Klicke auf die Karte, um den Standort zu setzen.')).toBeTruthy();
    mockHandlers.click?.({ latlng: { lat: 47.123456789, lng: 190.5 } });
    expect(onChange).toHaveBeenCalledWith({ lat: 47.123457, lng: -169.5 });
  });
});

describe('LocationPicker (native)', () => {
  it('renders nothing and does not load leaflet', async () => {
    jest.resetModules();
    jest.doMock('leaflet', () => {
      throw new Error('leaflet loaded');
    });
    jest.doMock('react-leaflet', () => {
      throw new Error('react-leaflet loaded');
    });
    const Native = require('../LocationPicker').default;
    const { toJSON } = await render(<Native value={null} onChange={() => {}} />);
    expect(toJSON()).toBeNull();
  });
});
