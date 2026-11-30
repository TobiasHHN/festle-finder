import { ApiError, configureClient, uploadToS3 } from '../client';
import type { UploadTicket } from '../types';

jest.mock('../../config', () => ({ getConfig: jest.fn() }));

const fetchMock = jest.fn();

const ticket: UploadTicket = {
  key: 'events/abc.jpg',
  url: 'https://bucket.s3.eu-central-1.amazonaws.com/',
  fields: { key: 'events/abc.jpg', 'Content-Type': 'image/jpeg', policy: 'p', 'x-amz-signature': 's' },
  expiresAt: '2030-01-01T00:00:00Z',
};

const file = new Blob(['x'], { type: 'image/jpeg' });

let appended: Array<[string, unknown]>;

beforeEach(() => {
  fetchMock.mockReset();
  (globalThis as { fetch: unknown }).fetch = fetchMock;
  configureClient({ apiUrl: 'https://api.example.com', useMocks: false });
  appended = [];
  const orig = FormData.prototype.append;
  jest.spyOn(FormData.prototype, 'append').mockImplementation(function (
    this: FormData,
    ...args: unknown[]
  ) {
    appended.push([args[0] as string, args[1]]);
    return (orig as (...a: unknown[]) => void).apply(this, args);
  } as typeof FormData.prototype.append);
});

afterEach(() => {
  jest.restoreAllMocks();
  configureClient(null);
});

describe('uploadToS3', () => {
  it('POSTs multipart to ticket.url without auth/content-type, fields in order, file last', async () => {
    fetchMock.mockResolvedValue({ ok: true, status: 204 });
    await expect(uploadToS3(ticket, file)).resolves.toBeUndefined();

    const [url, init] = fetchMock.mock.calls[0] as [string, { method: string; headers?: Record<string, string>; body: unknown }];
    expect(url).toBe(ticket.url);
    expect(init.method).toBe('POST');
    expect(init.body).toBeInstanceOf(FormData);
    const h = Object.keys(init.headers ?? {}).map((k) => k.toLowerCase());
    expect(h).not.toContain('authorization');
    expect(h).not.toContain('content-type');
    expect(appended.map(([k]) => k)).toEqual([...Object.keys(ticket.fields), 'file']);
    expect(appended[appended.length - 1][0]).toBe('file');
  });

  it('maps non-2xx to UPLOAD_FAILED with status', async () => {
    fetchMock.mockResolvedValue({ ok: false, status: 403 });
    await expect(uploadToS3(ticket, file)).rejects.toMatchObject({ status: 403, code: 'UPLOAD_FAILED' });
    await expect(uploadToS3(ticket, file)).rejects.toBeInstanceOf(ApiError);
  });

  it('rejects a 200 response with UPLOAD_FAILED (only 204 resolves)', async () => {
    fetchMock.mockResolvedValue({ ok: true, status: 200 });
    await expect(uploadToS3(ticket, file)).rejects.toMatchObject({ status: 200, code: 'UPLOAD_FAILED' });
  });

  it('maps fetch failure to NETWORK_ERROR', async () => {
    fetchMock.mockRejectedValue(new Error('offline'));
    await expect(uploadToS3(ticket, file)).rejects.toMatchObject({
      status: 0,
      code: 'NETWORK_ERROR',
      message: 'offline',
    });
  });

  it('makes no fetch call in mock mode', async () => {
    configureClient({ apiUrl: 'https://api.example.com', useMocks: true });
    await expect(uploadToS3(ticket, file)).resolves.toBeUndefined();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
