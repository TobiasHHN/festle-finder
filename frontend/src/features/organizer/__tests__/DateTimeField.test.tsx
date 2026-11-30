import { fireEvent, render, screen } from '@testing-library/react-native';
import DateTimeField from '../DateTimeField';

describe('DateTimeField (native)', () => {
  it('shows label and format hint, converts value', async () => {
    await render(<DateTimeField label="Beginn" value="2026-07-18T18:30" onChange={() => {}} testID="start" />);
    expect(screen.getByText('Beginn')).toBeTruthy();
    expect(screen.getByText('Format: TT.MM.JJJJ HH:MM')).toBeTruthy();
    expect(screen.getByTestId('start').props.value).toBe('18.07.2026 18:30');
  });

  it('emits the ISO-local form for valid input and empty string otherwise', async () => {
    const onChange = jest.fn();
    await render(<DateTimeField label="Beginn" value="" onChange={onChange} testID="start" />);
    await fireEvent.changeText(screen.getByTestId('start'), '1.2.2027 9:05');
    expect(onChange).toHaveBeenLastCalledWith('2027-02-01T09:05');
    await fireEvent.changeText(screen.getByTestId('start'), '1.2.20');
    expect(onChange).toHaveBeenLastCalledWith('');
  });

  it('shows the error text', async () => {
    await render(<DateTimeField label="Beginn" value="" onChange={() => {}} error="Pflichtfeld" />);
    expect(screen.getByText('Pflichtfeld')).toBeTruthy();
  });
});

describe('DateTimeField (web)', () => {
  // The DOM <label>/<input> cannot be rendered by the RN test renderer, so check the server markup instead.
  it('renders a labelled datetime-local input with the value and error wiring', () => {
    const Web = require('../DateTimeField.web').default;
    const { renderToStaticMarkup } = require('react-dom/server');
    const html: string = renderToStaticMarkup(
      <Web label="Beginn" value="2026-07-18T18:30" onChange={() => {}} testID="s" error="Pflichtfeld" required />,
    );
    expect(html).toContain('type="datetime-local"');
    expect(html).toContain('value="2026-07-18T18:30"');
    expect(html).toContain('for="s-input"');
    expect(html).toContain('aria-invalid="true"');
    expect(html).toContain('aria-describedby="s-error"');
    expect(html).toContain('Beginn');
  });
});
