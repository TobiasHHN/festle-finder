import { act, renderHook } from '@testing-library/react-native';

import { ApiError } from '../../../api/errors';
import { useImageUpload } from '../useImageUpload';

const mockRequestUpload = jest.fn();
const mockUploadToS3 = jest.fn();
jest.mock('../../../api/client', () => ({
  requestUpload: (...a: unknown[]) => mockRequestUpload(...a),
  uploadToS3: (...a: unknown[]) => mockUploadToS3(...a),
}));

const file = (type: string, size: number) => ({ type, size, name: 'x.png' }) as unknown as Blob & { name: string };
const ticket = { key: 'images/u/1.png', url: 'https://s3', fields: {}, expiresAt: '' };

beforeEach(() => {
  jest.clearAllMocks();
  (URL as unknown as { createObjectURL: unknown }).createObjectURL = jest.fn(() => 'blob:1');
  (URL as unknown as { revokeObjectURL: unknown }).revokeObjectURL = jest.fn();
});

describe('useImageUpload', () => {
  it('rejects wrong type and too large files without a request', async () => {
    const { result } = await renderHook(() => useImageUpload());
    await act(async () => {
      await expect(result.current.upload(file('image/gif', 10))).rejects.toThrow();
    });
    expect(result.current.error).toBe('Nur JPEG, PNG oder WebP erlaubt.');
    await act(async () => {
      await expect(result.current.upload(file('image/png', 6_000_000))).rejects.toThrow();
    });
    expect(result.current.error).toBe('Das Bild ist größer als 5 MB.');
    expect(mockRequestUpload).not.toHaveBeenCalled();
  });

  it('uploads, returns the key and stores a preview', async () => {
    mockRequestUpload.mockResolvedValue(ticket);
    mockUploadToS3.mockResolvedValue(undefined);
    const f = file('image/png', 100);
    const { result } = await renderHook(() => useImageUpload());
    let key = '';
    await act(async () => {
      key = await result.current.upload(f);
    });
    expect(key).toBe(ticket.key);
    expect(mockRequestUpload).toHaveBeenCalledWith({ contentType: 'image/png', size: 100 });
    expect(mockUploadToS3).toHaveBeenCalledWith(ticket, f);
    expect(result.current.previews[ticket.key]).toBe('blob:1');
    expect(result.current.uploading).toBe(false);
    await act(async () => result.current.forget(ticket.key));
    expect(result.current.previews[ticket.key]).toBeUndefined();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:1');
  });

  it('exposes a German error and unauthorized flag on failure', async () => {
    mockRequestUpload.mockRejectedValue(new ApiError(401, 'UNAUTHORIZED', 'x'));
    const { result } = await renderHook(() => useImageUpload());
    await act(async () => {
      await expect(result.current.upload(file('image/png', 1))).rejects.toBeInstanceOf(ApiError);
    });
    expect(result.current.error).toBe('Upload fehlgeschlagen. Bitte erneut versuchen.');
    expect(result.current.unauthorized).toBe(true);
    expect(result.current.previews).toEqual({});
  });
});
