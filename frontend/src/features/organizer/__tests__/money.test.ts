import { formatEuroInput, parseEuro } from '../money';

describe('parseEuro', () => {
  it.each([
    ['10', 1000],
    ['10,5', 1050],
    ['10,50', 1050],
    ['10.50', 1050],
    ['1.234,50', 123450],
    ['1.234', 123400],
    ['  7,00 € ', 700],
    ['€5', 500],
    ['0', 0],
    ['0,01', 1],
    ['100.000,00', 10_000_000],
    ['100000', 10_000_000],
  ])('parses %j to %j cents', (input, cents) => {
    expect(parseEuro(input)).toBe(cents);
  });

  it.each(['', '  ', 'abc', '10,555', '100.000,5', '-1', '1,2,3', '100.000,01', '100001', '1.23.456', '10 €€€x'])(
    'rejects %j',
    (input) => {
      expect(parseEuro(input)).toBeNull();
    },
  );
});

describe('formatEuroInput', () => {
  it('formats cents without sign or thousands separator', () => {
    expect(formatEuroInput(1050)).toBe('10,50');
    expect(formatEuroInput(0)).toBe('0,00');
    expect(formatEuroInput(5)).toBe('0,05');
    expect(formatEuroInput(123450)).toBe('1234,50');
  });

  it('round-trips through parseEuro', () => {
    for (const c of [0, 1, 99, 1000, 123456, 10_000_000]) {
      expect(parseEuro(formatEuroInput(c))).toBe(c);
    }
  });
});
