import { useCallback, useEffect, useRef, useState } from 'react';

import { requestUpload, uploadToS3 } from '../../api/client';
import { isUnauthorized } from '../../ui/errors';
import { checkFile } from './images';

export type UploadFile = Blob & { name?: string };

const UPLOAD_ERROR = 'Upload fehlgeschlagen. Bitte erneut versuchen.';

export interface ImageUpload {
  upload(file: UploadFile): Promise<string>;
  uploading: boolean;
  error: string | null;
  unauthorized: boolean;
  previews: Record<string, string>;
  forget(key: string): void;
}

function revoke(url: string): void {
  try {
    if (typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') URL.revokeObjectURL(url);
  } catch {
    // ignore
  }
}

export function useImageUpload(): ImageUpload {
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [unauthorized, setUnauthorized] = useState(false);
  const [previews, setPreviews] = useState<Record<string, string>>({});
  const live = useRef<Record<string, string>>({});
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    const urls = live.current;
    return () => {
      mounted.current = false;
      Object.values(urls).forEach(revoke);
    };
  }, []);

  const upload = useCallback(async (file: UploadFile): Promise<string> => {
    const invalid = checkFile(file);
    if (invalid) {
      setError(invalid);
      throw new Error(invalid);
    }
    setError(null);
    setUnauthorized(false);
    setUploading(true);
    try {
      const ticket = await requestUpload({ contentType: file.type, size: file.size });
      await uploadToS3(ticket, file);
      if (typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
        const url = URL.createObjectURL(file);
        live.current[ticket.key] = url;
        if (mounted.current) setPreviews((p) => ({ ...p, [ticket.key]: url }));
      }
      return ticket.key;
    } catch (e) {
      if (mounted.current) {
        setError(UPLOAD_ERROR);
        setUnauthorized(isUnauthorized(e));
      }
      throw e;
    } finally {
      if (mounted.current) setUploading(false);
    }
  }, []);

  const forget = useCallback((key: string) => {
    const url = live.current[key];
    if (url) {
      revoke(url);
      delete live.current[key];
    }
    setPreviews((p) => {
      if (!(key in p)) return p;
      const { [key]: _drop, ...rest } = p;
      return rest;
    });
  }, []);

  return { upload, uploading, error, unauthorized, previews, forget };
}
