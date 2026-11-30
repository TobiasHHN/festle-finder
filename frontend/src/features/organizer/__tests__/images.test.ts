import { MAX_IMAGE_BYTES, checkFile, moveImage, removeImage } from '../images';

describe('checkFile', () => {
  it('accepts allowed types up to 5 MB', () => {
    for (const type of ['image/jpeg', 'image/png', 'image/webp']) {
      expect(checkFile({ type, size: MAX_IMAGE_BYTES })).toBeNull();
    }
  });
  it('rejects other types', () => {
    expect(checkFile({ type: 'image/gif', size: 10 })).toBe('Nur JPEG, PNG oder WebP erlaubt.');
  });
  it('rejects files over 5 MB', () => {
    expect(checkFile({ type: 'image/png', size: MAX_IMAGE_BYTES + 1 })).toBe('Das Bild ist größer als 5 MB.');
  });
});

describe('moveImage / removeImage', () => {
  it('moves without mutating', () => {
    const l = ['a', 'b', 'c'];
    expect(moveImage(l, 1, -1)).toEqual(['b', 'a', 'c']);
    expect(moveImage(l, 1, 1)).toEqual(['a', 'c', 'b']);
    expect(l).toEqual(['a', 'b', 'c']);
  });
  it('ignores out-of-range moves', () => {
    expect(moveImage(['a', 'b'], 0, -1)).toEqual(['a', 'b']);
    expect(moveImage(['a', 'b'], 1, 1)).toEqual(['a', 'b']);
  });
  it('removes by index', () => {
    expect(removeImage(['a', 'b', 'c'], 1)).toEqual(['a', 'c']);
    expect(removeImage(['a'], 5)).toEqual(['a']);
  });
});
