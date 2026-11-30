import { fireEvent, render, screen } from '@testing-library/react-native';
import { FilterBar, type FilterBarProps } from '../FilterBar';
import { parseDateInput } from '../../map/dateRange';

function setup(over: Partial<FilterBarProps> = {}) {
  const props: FilterBarProps = {
    radiusKm: 25,
    onRadiusChange: jest.fn(),
    preset: 'upcoming',
    onPresetChange: jest.fn(),
    onCustomRange: jest.fn(),
    types: [],
    onToggleType: jest.fn(),
    city: '',
    onCityChange: jest.fn(),
    ...over,
  };
  return props;
}

describe('FilterBar', () => {
  it('shows visible section labels', async () => {
    await render(<FilterBar {...setup()} />);
    for (const l of ['Umkreis', 'Zeitraum', 'Art', 'Ort']) {
      expect(screen.getByText(l)).toBeOnTheScreen();
    }
  });

  it.each([5, 10, 25, 50])('radius chip %i km calls onRadiusChange', async (km) => {
    const props = setup();
    await render(<FilterBar {...props} />);
    await fireEvent.press(screen.getByRole('radio', { name: `${km} km` }));
    expect(props.onRadiusChange).toHaveBeenCalledWith(km);
  });

  it('exposes the selected state', async () => {
    await render(<FilterBar {...setup({ radiusKm: 10, types: ['club'] })} />);
    expect(screen.getByRole('radio', { name: '10 km' })).toBeChecked();
    expect(screen.getByRole('radio', { name: '25 km' })).not.toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'Club' })).toBeChecked();
    expect(screen.getByRole('radio', { name: 'Alle kommenden' })).toBeChecked();
  });

  it.each([
    ['Heute', 'today'],
    ['Dieses Wochenende', 'weekend'],
    ['Alle kommenden', 'upcoming'],
  ])('preset chip %s calls onPresetChange', async (label, value) => {
    const props = setup();
    await render(<FilterBar {...props} />);
    await fireEvent.press(screen.getByRole('radio', { name: label }));
    expect(props.onPresetChange).toHaveBeenCalledWith(value);
  });

  it('custom range: valid input calls onCustomRange', async () => {
    const props = setup();
    await render(<FilterBar {...props} />);
    await fireEvent.press(screen.getByRole('radio', { name: 'Zeitraum…' }));
    await fireEvent.changeText(screen.getByLabelText('Von'), '2027-03-01');
    await fireEvent.changeText(screen.getByLabelText('Bis'), '2027-03-05');
    await fireEvent.press(screen.getByRole('button', { name: 'Übernehmen' }));
    expect(props.onCustomRange).toHaveBeenCalledWith(
      parseDateInput('2027-03-01'),
      parseDateInput('2027-03-05', true),
    );
  });

  it('custom range: "Bis" is optional', async () => {
    const props = setup();
    await render(<FilterBar {...props} />);
    await fireEvent.press(screen.getByRole('radio', { name: 'Zeitraum…' }));
    await fireEvent.changeText(screen.getByLabelText('Von'), '2027-03-01');
    await fireEvent.press(screen.getByRole('button', { name: 'Übernehmen' }));
    expect(props.onCustomRange).toHaveBeenCalledWith(parseDateInput('2027-03-01'), undefined);
  });

  it('custom range: invalid format shows inline error, no callback', async () => {
    const props = setup();
    await render(<FilterBar {...props} />);
    await fireEvent.press(screen.getByRole('radio', { name: 'Zeitraum…' }));
    await fireEvent.changeText(screen.getByLabelText('Von'), '01.03.2027');
    await fireEvent.press(screen.getByRole('button', { name: 'Übernehmen' }));
    expect(screen.getByText('Bitte ein Datum im Format JJJJ-MM-TT eingeben.')).toBeOnTheScreen();
    expect(props.onCustomRange).not.toHaveBeenCalled();
  });

  it('custom range: "Bis" before "Von" shows error, no callback', async () => {
    const props = setup();
    await render(<FilterBar {...props} />);
    await fireEvent.press(screen.getByRole('radio', { name: 'Zeitraum…' }));
    await fireEvent.changeText(screen.getByLabelText('Von'), '2027-03-05');
    await fireEvent.changeText(screen.getByLabelText('Bis'), '2027-03-01');
    await fireEvent.press(screen.getByRole('button', { name: 'Übernehmen' }));
    expect(screen.getByText('„Bis“ muss nach „Von“ liegen.')).toBeOnTheScreen();
    expect(props.onCustomRange).not.toHaveBeenCalled();
  });

  it('type chip calls onToggleType', async () => {
    const props = setup();
    await render(<FilterBar {...props} />);
    await fireEvent.press(screen.getByRole('checkbox', { name: 'Konzert' }));
    expect(props.onToggleType).toHaveBeenCalledWith('concert');
  });

  it('city typing calls onCityChange; clear button empties it', async () => {
    const props = setup({ city: 'Kon' });
    await render(<FilterBar {...props} />);
    await fireEvent.changeText(screen.getByLabelText('Ort filtern'), 'Konstanz');
    expect(props.onCityChange).toHaveBeenCalledWith('Konstanz');
    await fireEvent.press(screen.getByRole('button', { name: 'Ort löschen' }));
    expect(props.onCityChange).toHaveBeenLastCalledWith('');
  });

  it('hides the clear button when city is empty', async () => {
    await render(<FilterBar {...setup()} />);
    expect(screen.queryByRole('button', { name: 'Ort löschen' })).toBeNull();
  });
});
