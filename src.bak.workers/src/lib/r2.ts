export interface UploadOptions {
  project: string;
  filename: string;
  body: ReadableStream | ArrayBuffer | ArrayBufferView | Blob | string;
  contentType?: string;
  customMetadata?: Record<string, string>;
}

export class R2Helper {
  constructor(
    private readonly bucket: R2Bucket,
    private readonly signingKey: string,
  ) {}

  /**
   * Upload an object. Key is built as `{project}/{timestamp}_{filename}`.
   * Returns the full R2 key.
   */
  async upload(opts: UploadOptions): Promise<string> {
    const safeProject = sanitizeSegment(opts.project);
    const safeFilename = sanitizeSegment(opts.filename);
    const key = `${safeProject}/${Date.now()}_${safeFilename}`;
    await this.bucket.put(key, opts.body, {
      httpMetadata: opts.contentType ? { contentType: opts.contentType } : undefined,
      customMetadata: opts.customMetadata,
    });
    return key;
  }

  async download(key: string): Promise<R2ObjectBody | null> {
    return this.bucket.get(key);
  }

  async head(key: string): Promise<R2Object | null> {
    return this.bucket.head(key);
  }

  async delete(key: string): Promise<void> {
    await this.bucket.delete(key);
  }

  async list(prefix?: string, limit = 1000): Promise<R2Objects> {
    return this.bucket.list({ prefix, limit });
  }

  /**
   * Generate a Worker-proxied signed URL for `key`.
   *
   * This is NOT an S3-style presigned URL — the client calls back to this
   * Worker, which validates the HMAC signature and streams the R2 object.
   * Simpler, no AWS SDK dependency, no R2 S3 credentials required.
   *
   * If you need direct client→R2 upload/download bypassing the Worker,
   * swap this out for `aws4fetch` + R2 S3 endpoint + R2 access keys.
   */
  async createSignedUrl(
    key: string,
    opts: { expiresInSeconds?: number; basePath?: string } = {},
  ): Promise<string> {
    const expiresIn = opts.expiresInSeconds ?? 3600;
    const basePath = opts.basePath ?? "/r2";
    const expires = Math.floor(Date.now() / 1000) + expiresIn;
    const sig = await hmacHex(this.signingKey, `${key}\n${expires}`);
    const params = new URLSearchParams({ k: key, e: String(expires), s: sig });
    return `${basePath}?${params.toString()}`;
  }

  /**
   * Verify a signed URL's query params. Returns the R2 key if valid, null otherwise.
   */
  async verifySignedUrl(params: URLSearchParams): Promise<string | null> {
    const key = params.get("k");
    const expiresStr = params.get("e");
    const sig = params.get("s");
    if (!key || !expiresStr || !sig) return null;
    const expires = Number.parseInt(expiresStr, 10);
    if (!Number.isFinite(expires)) return null;
    if (Math.floor(Date.now() / 1000) > expires) return null;
    const expected = await hmacHex(this.signingKey, `${key}\n${expires}`);
    return timingSafeEqual(sig, expected) ? key : null;
  }
}

export function getR2(bucket: R2Bucket, signingKey: string): R2Helper {
  return new R2Helper(bucket, signingKey);
}

function sanitizeSegment(s: string): string {
  return s
    .replace(/[\x00-\x1f\x7f]/g, "")
    .replace(/[\\/]/g, "_")
    .replace(/\s+/g, "_")
    .slice(0, 256);
}

async function hmacHex(key: string, message: string): Promise<string> {
  const enc = new TextEncoder();
  const cryptoKey = await crypto.subtle.importKey(
    "raw",
    enc.encode(key),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sigBuf = await crypto.subtle.sign("HMAC", cryptoKey, enc.encode(message));
  return [...new Uint8Array(sigBuf)]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}
