import { formatAddress, formatMoney } from '../format';

const norm = (s: string) => s.replace(/[\u00A0\u202F]/g, ' ');

describe('formatMoney', () => {
  it('formats cents as EUR in de-DE', () => {
    expect(norm(formatMoney({ amount: 1050, currency: 'EUR' }))).toBe('10,50 €');
    expect(norm(formatMoney({ amount: 0, currency: 'EUR' }))).toBe('0,00 €');
  });
});

describe('formatAddress', () => {
  it('returns street, zip+city, country', () => {
    expect(
      formatAddress({ street: 'Hauptstr. 1', zip: '70173', city: 'Stuttgart', country: 'DE' }),
    ).toEqual(['Hauptstr. 1', '70173 Stuttgart', 'DE']);
  });
});
