import { gunzipSync } from 'node:zlib';
import type { NextRequest } from 'next/server';
import { ApiError } from './api-helpers';

const MAX_DECOMPRESSED_BYTES = 50 * 1024 * 1024; // 50 MB guard against malformed/zip-bomb payloads

/**
 * Membaca body request JSON baik dalam bentuk terkompresi gzip
 * (`Content-Type: application/octet-stream` + `X-Payload-Encoding: gzip`) maupun JSON biasa.
 */
export async function readCompressedJsonBody<T>(req: NextRequest): Promise<T> {
  const encoding = (req.headers.get('x-payload-encoding') ?? '').toLowerCase().trim();
  const contentType = (req.headers.get('content-type') ?? '').toLowerCase();

  try {
    if (encoding === 'gzip' || contentType.includes('application/octet-stream') || contentType.includes('application/gzip')) {
      const rawBuf = Buffer.from(await req.arrayBuffer());
      const decompressed = gunzipSync(rawBuf, { maxOutputLength: MAX_DECOMPRESSED_BYTES });
      return JSON.parse(decompressed.toString('utf8')) as T;
    }
    return (await req.json()) as T;
  } catch {
    throw new ApiError(400, 'Format payload upload terkompresi tidak valid atau rusak. Silakan coba upload ulang.');
  }
}
