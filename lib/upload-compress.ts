export const MAX_VERCEL_UPLOAD_BYTES = 3_800_000;

export function formatBytesCompact(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1).replace('.', ',')} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2).replace('.', ',')} MB`;
}

export interface CompressedJsonPayload {
  body: BodyInit;
  headers: Record<string, string>;
  rawBytes: number;
  compressedBytes: number;
  isGzipped: boolean;
}

/**
 * Mengompres payload JSON memakai CompressionStream('gzip') bawaan browser
 * agar payload upload jauh di bawah batas request body 4,5 MB Vercel tanpa kehilangan data.
 */
export async function compressJsonPayload(payload: unknown): Promise<CompressedJsonPayload> {
  const jsonString = JSON.stringify(payload);
  const rawBytes = new TextEncoder().encode(jsonString).byteLength;

  if (typeof CompressionStream === 'undefined') {
    return {
      body: jsonString,
      headers: { 'Content-Type': 'application/json' },
      rawBytes,
      compressedBytes: rawBytes,
      isGzipped: false,
    };
  }

  const stream = new Blob([jsonString]).stream().pipeThrough(new CompressionStream('gzip'));
  const compressedBlob = await new Response(stream).blob();

  return {
    body: compressedBlob,
    headers: {
      'Content-Type': 'application/octet-stream',
      'X-Payload-Encoding': 'gzip',
    },
    rawBytes,
    compressedBytes: compressedBlob.size,
    isGzipped: true,
  };
}
