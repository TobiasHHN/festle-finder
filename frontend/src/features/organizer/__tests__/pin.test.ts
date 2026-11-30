import { pinFromClick } from '../pin';

describe('pinFromClick', () => {
  it('rounds to 6 decimals', () => {
    expect(pinFromClick(47.66123456789, 9.17123449)).toEqual({ lat: 47.661235, lng: 9.171234 });
  });
  it('wraps longitude into -180..180', () => {
    expect(pinFromClick(10, 190).lng).toBe(-170);
    expect(pinFromClick(10, -190).lng).toBe(170);
    expect(pinFromClick(10, 540).lng).toBe(180);
  });
  it('clamps latitude', () => {
    expect(pinFromClick(95, 0).lat).toBe(90);
    expect(pinFromClick(-95, 0).lat).toBe(-90);
  });
});
