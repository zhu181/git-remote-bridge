/**
 * The shared request-body reader — spec chapter 08 §3 and §8.3.
 *
 * Extracted from the server entry point so that the compatibility facade (chapter 11) reads
 * request bodies under exactly the same size and content-type rules as `/v1`.
 */

import type { IncomingMessage } from 'node:http';

import { serverErrors } from './errors.js';

/** The maximum body the server accepts — chapter 08 §8.3 (1 MiB). */
export const MAX_BODY_BYTES = 1024 * 1024;

/** The body of the request, parsed as JSON — chapter 08 §3 and §8.3. */
export async function readBody(req: IncomingMessage): Promise<Record<string, unknown> | undefined> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as string);
    size += buffer.length;
    if (size > MAX_BODY_BYTES) throw serverErrors.payloadTooLarge();
    chunks.push(buffer);
  }
  if (size === 0) return undefined;
  const contentType = req.headers['content-type'];
  if (contentType !== undefined && !/^application\/json\b/i.test(contentType)) {
    throw serverErrors.invalidJsonBody();
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw serverErrors.invalidJsonBody();
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw serverErrors.invalidJsonBody();
  }
  return parsed as Record<string, unknown>;
}
