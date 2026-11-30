import { Text } from 'react-native';
import { fireEvent, render, screen } from '@testing-library/react-native';

import { ImageList } from '../ImageList';

const keys = ['images/a/one.png', 'images/a/two.png', 'images/a/three.png'];

describe('ImageList', () => {
  it('labels the first image as Titelbild and shows the counter and hint', async () => {
    await render(<ImageList keys={keys} previews={{}} cloudfrontDomain={null} onChange={jest.fn()} />);
    expect(screen.getAllByText('Titelbild')).toHaveLength(1);
    expect(screen.getByText('3/5 Bilder')).toBeTruthy();
    expect(screen.queryByRole('heading')).toBeNull();
    expect(screen.getByText('Entfernte Bilder werden beim Speichern endgültig gelöscht.')).toBeTruthy();
  });

  it('falls back to the filename without domain', async () => {
    await render(<ImageList keys={keys} previews={{}} cloudfrontDomain={null} onChange={jest.fn()} />);
    expect(screen.getByText('one.png')).toBeTruthy();
  });

  it('renders images from preview or CloudFront', async () => {
    await render(
      <ImageList keys={keys} previews={{ [keys[0]]: 'blob:1' }} cloudfrontDomain="cdn.example.com" onChange={jest.fn()} />,
    );
    expect(screen.getByLabelText('Bild 1').props.source).toEqual({ uri: 'blob:1' });
    expect(screen.getByLabelText('Bild 2').props.source).toEqual({ uri: 'https://cdn.example.com/images/a/two.png' });
  });

  it('moves and removes via onChange', async () => {
    const onChange = jest.fn();
    await render(<ImageList keys={keys} previews={{}} cloudfrontDomain={null} onChange={onChange} />);
    await fireEvent.press(screen.getByLabelText('Bild 2 nach vorne'));
    expect(onChange).toHaveBeenLastCalledWith([keys[1], keys[0], keys[2]]);
    await fireEvent.press(screen.getByLabelText('Bild 2 nach hinten'));
    expect(onChange).toHaveBeenLastCalledWith([keys[0], keys[2], keys[1]]);
    await fireEvent.press(screen.getByLabelText('Bild 3 entfernen'));
    expect(onChange).toHaveBeenLastCalledWith([keys[0], keys[1]]);
  });

  it('disables move at the ends', async () => {
    const onChange = jest.fn();
    await render(<ImageList keys={keys} previews={{}} cloudfrontDomain={null} onChange={onChange} />);
    await fireEvent.press(screen.getByLabelText('Bild 1 nach vorne'));
    await fireEvent.press(screen.getByLabelText('Bild 3 nach hinten'));
    expect(onChange).not.toHaveBeenCalled();
  });

  it('shows the picker below 5 images and a note at 5', async () => {
    const picker = <Text>PICKER</Text>;
    const { rerender } = await render(
      <ImageList keys={keys} previews={{}} cloudfrontDomain={null} onChange={jest.fn()} picker={picker} />,
    );
    expect(screen.getByText('PICKER')).toBeTruthy();
    await rerender(
      <ImageList
        keys={[...keys, 'images/a/4.png', 'images/a/5.png']}
        previews={{}}
        cloudfrontDomain={null}
        onChange={jest.fn()}
        picker={picker}
      />,
    );
    expect(screen.queryByText('PICKER')).toBeNull();
    expect(screen.getByText('Maximal 5 Bilder')).toBeTruthy();
  });
});
