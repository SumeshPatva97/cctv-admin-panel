import { env } from '@/lib/env';
import { createApiClient, saveBlob, type DownloadOptions } from './client';

/** The application-wide API client (cookie session, CSRF, refresh-and-retry). */
export const api = createApiClient({ baseUrl: env.apiBaseUrl });

/** Download a file from the API and save it through the browser. */
export async function downloadFile(path: string, options?: DownloadOptions): Promise<void> {
  const { blob, filename } = await api.download(path, options);
  saveBlob(blob, filename);
}

export { createApiClient, saveBlob, newIdempotencyKey } from './client';
export type {
  ApiClient,
  ApiClientHandlers,
  AccessRestriction,
  DownloadOptions,
  DownloadResult,
  QueryParams,
  QueryValue,
  RequestOptions,
  SessionEndReason,
} from './client';
export { ApiError, getErrorMessage, isApiError } from './errors';
export type { ErrorCode, ClientErrorCode } from './errors';
