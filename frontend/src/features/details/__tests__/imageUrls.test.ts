import { imageUrl, imageUrls } from '../imageUrls';

describe('imageUrl', () => {
  it('joins domain and key without adding images/', () => {
    expect(imageUrl('https://cdn.example.com', 'images/a.jpg')).toBe('https://cdn.example.com/images/a.jpg');
  });
  it('strips a leading slash', () => {
    expect(imageUrl('https://cdn.example.com', '/images/a.jpg')).toBe('https://cdn.example.com/images/a.jpg');
  });
});

describe('imageUrls', () => {
  it('returns [] when domain is null', () => {
    expect(imageUrls(null, ['a', 'b'])).toEqual([]);
  });
  it('keeps order', () => {
    expect(imageUrls('https://d.io', ['x', '/y'])).toEqual(['https://d.io/x', 'https://d.io/y']);
  });
});
