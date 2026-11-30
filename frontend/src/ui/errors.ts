import { ApiError } from '../api/errors';

/** True when the API answered 401 (token expired or missing). */
export function isUnauthorized(e: unknown): boolean {
  return e instanceof ApiError && e.status === 401;
}
