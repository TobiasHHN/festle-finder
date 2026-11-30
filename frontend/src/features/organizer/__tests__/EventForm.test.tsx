import { fireEvent, render, screen } from '@testing-library/react-native';
import React from 'react';
import { TextInput } from 'react-native';

import { EventForm } from '../EventFormView';
import { emptyForm, MAX_MENU, MAX_PRICES, type FormState } from '../eventForm';

jest.mock('../DateTimeField', () => {
  const { Text, TextInput } = require('react-native');
  return {
    __esModule: true,
    default: ({ label, value, onChange, testID, error }: any) => (
      <>
        <TextInput accessibilityLabel={label} testID={`dt-${testID}`} value={value} onChangeText={onChange} />
        {error ? <Text>{error}</Text> : null}
      </>
    ),
  };
});
jest.mock('../LocationPicker', () => {
  const { Pressable, Text } = require('react-native');
  return {
    __esModule: true,
    default: ({ value, onChange }: any) => (
      <Pressable testID="map" onPress={() => onChange({ lat: 48.1, lng: 11.5 })}>
        <Text testID="pin">{value ? `${value.lat},${value.lng}` : 'none'}</Text>
      </Pressable>
    ),
  };
});


/** Returns the TextInput instances on which focus() was called, as their props.testID/accessibilityLabel. */
function spyFocus() {
  const spy = jest.spyOn(TextInput.prototype, 'focus');
  return {
    spy,
    labels: () => spy.mock.contexts.map((c) => (c as { props: { accessibilityLabel?: string } }).props.accessibilityLabel),
  };
}

const onSubmit = jest.fn();
const onBack = jest.fn();

function valid(): FormState {
  return {
    ...emptyForm(),
    title: 'Sommerfest',
    type: 'party',
    startsAt: '2099-07-01T20:00',
    street: 'Hauptstr. 1',
    zip: '80331',
    city: 'München',
    lat: '48.137',
    lng: '11.575',
  };
}

async function show(initial: FormState = emptyForm(), extra: Partial<React.ComponentProps<typeof EventForm>> = {}) {
  await render(
    <EventForm mode="create" title="Neue Veranstaltung" initial={initial} onSubmit={onSubmit} onBack={onBack} {...extra} />,
  );
}

beforeEach(() => {
  jest.clearAllMocks();
  onSubmit.mockResolvedValue(undefined);
});

describe('EventForm (AC-15..AC-20)', () => {
  it('renders all sections and fields; country defaults to DE', async () => {
    await show();
    for (const t of ['Allgemein', 'Wann', 'Ort', 'Preise', 'Speisekarte']) {
      expect(screen.getByText(t)).toBeTruthy();
    }
    for (const l of ['Titel', 'Beschreibung', 'Beginn', 'Straße', 'PLZ', 'Stadt', 'Land', 'Breitengrad', 'Längengrad']) {
      expect(screen.getByLabelText(l)).toBeTruthy();
    }
    expect(screen.getByTestId('country').props.value).toBe('DE');
    expect(screen.getByText('Neue Veranstaltung')).toBeTruthy();
    expect(screen.getAllByRole('radio')).toHaveLength(6);
  });

  it('selects an event type', async () => {
    await show();
    await fireEvent.press(screen.getByLabelText('Konzert'));
    expect(screen.getByLabelText('Konzert').props.accessibilityState.checked).toBe(true);
    expect(screen.getByLabelText('Party').props.accessibilityState.checked).toBe(false);
  });

  it('adds and removes price and menu rows and enforces limits', async () => {
    await show();
    await fireEvent.press(screen.getByText('Preis hinzufügen'));
    await fireEvent.press(screen.getByText('Preis hinzufügen'));
    expect(screen.getByTestId('prices-1-label')).toBeTruthy();
    await fireEvent.press(screen.getByLabelText('Preis 1 entfernen'));
    expect(screen.queryByTestId('prices-1-label')).toBeNull();
    expect(screen.getByTestId('prices-0-label')).toBeTruthy();

    await fireEvent.press(screen.getByText('Eintrag hinzufügen'));
    expect(screen.getByTestId('menu-0-name')).toBeTruthy();
    await fireEvent.press(screen.getByLabelText('Eintrag 1 entfernen'));
    expect(screen.queryByTestId('menu-0-name')).toBeNull();
  });

  it('disables add buttons at the limits', async () => {
    const f = {
      ...emptyForm(),
      prices: Array.from({ length: MAX_PRICES }, () => ({ label: 'a', amount: '1' })),
      menu: Array.from({ length: MAX_MENU }, () => ({ name: 'a', price: '' })),
    };
    await show(f);
    expect(screen.getByLabelText('Preis hinzufügen').props.accessibilityState.disabled).toBe(true);
    expect(screen.getByLabelText('Eintrag hinzufügen').props.accessibilityState.disabled).toBe(true);
  });

  it('lat/lng fields move the pin and the map fills the fields', async () => {
    await show();
    expect(screen.getByTestId('pin').props.children).toBe('none');
    await fireEvent.changeText(screen.getByTestId('lat'), '10,5');
    await fireEvent.changeText(screen.getByTestId('lng'), '20');
    expect(screen.getByTestId('pin').props.children).toBe('10.5,20');
    await fireEvent.press(screen.getByTestId('map'));
    expect(screen.getByTestId('lat').props.value).toBe('48.100000');
    expect(screen.getByTestId('lng').props.value).toBe('11.500000');
  });

  it('invalid input shows the message next to the field and does not submit', async () => {
    await show();
    await fireEvent.press(screen.getByText('Veranstaltung anlegen'));
    expect(screen.getByText('Titel ist erforderlich.')).toBeTruthy();
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('focuses the first invalid field: title when empty (AC-18)', async () => {
    await show();
    const { labels } = spyFocus();
    await fireEvent.press(screen.getByText('Veranstaltung anlegen'));
    expect(labels()).toEqual(['Titel']);
  });

  it('focuses a later field when only it is invalid (AC-18)', async () => {
    await show({ ...valid(), city: '' });
    const { labels } = spyFocus();
    await fireEvent.press(screen.getByText('Veranstaltung anlegen'));
    expect(labels()).toEqual(['Stadt']);
  });

  it('shows row errors at the offending row', async () => {
    await show({ ...valid(), prices: [{ label: 'Ticket', amount: 'abc' }] });
    await fireEvent.press(screen.getByText('Veranstaltung anlegen'));
    expect(screen.getByText('Bitte gib einen Betrag zwischen 0 und 100.000,00 € an.')).toBeTruthy();
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('valid input calls onSubmit once with the state', async () => {
    const init = valid();
    await show(init);
    await fireEvent.press(screen.getByText('Veranstaltung anlegen'));
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit).toHaveBeenCalledWith(init);
  });

  it('shows the server error', async () => {
    await show(emptyForm(), { serverError: 'Titel ungültig' });
    expect(screen.getByText('Titel ungültig')).toBeTruthy();
  });

  it('dirty + Zurück asks for confirmation', async () => {
    await show();
    await fireEvent.changeText(screen.getByTestId('title'), 'X');
    await fireEvent.press(screen.getByText('Zurück'));
    expect(onBack).not.toHaveBeenCalled();
    expect(screen.getByText('Ungespeicherte Änderungen verwerfen?')).toBeTruthy();
    await fireEvent.press(screen.getByText('Verwerfen'));
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it('dirty + Zurück + Abbrechen stays', async () => {
    await show();
    await fireEvent.changeText(screen.getByTestId('title'), 'X');
    await fireEvent.press(screen.getByText('Zurück'));
    await fireEvent.press(screen.getByText('Abbrechen'));
    expect(onBack).not.toHaveBeenCalled();
  });

  it('clean + Zurück leaves directly', async () => {
    await show();
    await fireEvent.press(screen.getByText('Zurück'));
    expect(onBack).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('Ungespeicherte Änderungen verwerfen?')).toBeNull();
  });

  it('uses mode-specific submit labels and merges address and map into one Ort section', async () => {
    await show();
    expect(screen.getByText('Veranstaltung anlegen')).toBeTruthy();
    expect(screen.queryByText('Standort')).toBeNull();
    expect(screen.getByTestId('zip').props.inputMode).toBe('numeric');
  });

  it('edit mode submit label', async () => {
    await show(emptyForm(), { mode: 'edit' });
    expect(screen.getByText('Änderungen speichern')).toBeTruthy();
  });

  it('renders imagesSlot (node and render function)', async () => {
    const { Text } = require('react-native');
    await show(emptyForm(), { imagesSlot: ({ imageKeys }) => <Text>{`keys:${imageKeys.length}`}</Text> });
    expect(screen.getByText('keys:0')).toBeTruthy();
  });
});
