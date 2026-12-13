import "server-only";

import { getPublicEnv } from "@/lib/env";
import { logger } from "@/lib/logger";
import type { createSupabaseServerClient } from "@/lib/supabase/server";
import {
  detectImageMimeFromBytes,
  isOwnedMessageAttachmentPath,
  MAX_MESSAGE_IMAGE_BYTES,
  MESSAGE_ATTACHMENTS_BUCKET,
  MESSAGE_ATTACHMENT_SIGNED_URL_TTL_SECONDS,
  type AllowedImageMime,
} from "@/lib/supabase/storage";

type SupabaseClientType = Awaited<ReturnType<typeof createSupabaseServerClient>>;

const MAGIC_BYTES_HEADER_LENGTH = 16;
const INSPECTION_SIGNED_URL_TTL_SECONDS = 60;
const INSPECTION_FETCH_TIMEOUT_MS = 10_000;

const EXPECTED_EXT_BY_MIME: Record<AllowedImageMime, string> = {
  "image/jpeg": ".jpg",
  "image/png": ".png",
  "image/webp": ".webp",
};

export interface VerifiedUploadedAttachment {
  storagePath: string;
  detectedMime: AllowedImageMime;
  byteSize: number;
}

export type AttachmentVerificationResult =
  | { ok: true; value: VerifiedUploadedAttachment }
  | { ok: false; error: string; deletedInvalidObject: boolean };

function isTrustedSupabaseSignedUrl(signedUrl: string): boolean {
  try {
    const target = new URL(signedUrl);
    if (target.protocol !== "https:" && target.protocol !== "http:") {
      return false;
    }
    const configured = new URL(getPublicEnv().supabaseUrl);
    return target.origin === configured.origin;
  } catch {
    return false;
  }
}

function parseTotalBytesFromHeaders(response: Response): number | null {
  const contentRange = response.headers.get("content-range");
  if (contentRange) {
    const match = contentRange.match(/^bytes\s+\d+-\d+\/(\d+)$/i);
    if (match?.[1]) {
      const total = Number.parseInt(match[1], 10);
      if (Number.isFinite(total) && total >= 0) {
        return total;
      }
    }
  }

  // On 200 OK (proxy ignored Range), Content-Length reflects the full object size.
  if (response.status === 200) {
    const contentLength = response.headers.get("content-length");
    if (contentLength) {
      const total = Number.parseInt(contentLength, 10);
      if (Number.isFinite(total) && total >= 0) {
        return total;
      }
    }
  }

  return null;
}

async function readLeadingBytes(
  response: Response,
  maxBytes: number
): Promise<Uint8Array> {
  if (!response.body) {
    const buffer = await response.arrayBuffer();
    return new Uint8Array(buffer.slice(0, maxBytes));
  }

  const reader = response.body.getReader();
  const collected = new Uint8Array(maxBytes);
  let offset = 0;

  try {
    while (offset < maxBytes) {
      const { value, done } = await reader.read();
      if (done || !value) break;
      const copyLen = Math.min(value.byteLength, maxBytes - offset);
      collected.set(value.subarray(0, copyLen), offset);
      offset += copyLen;
    }
  } finally {
    try {
      await reader.cancel();
    } catch {
      // Stream may already be closed
    }
  }

  return collected.subarray(0, offset);
}

export async function deleteInvalidMessageAttachment(
  supabase: SupabaseClientType,
  storagePath: string,
  meta: { userId: string; conversationId: string; reason: string }
): Promise<boolean> {
  const { error } = await supabase.storage
    .from(MESSAGE_ATTACHMENTS_BUCKET)
    .remove([storagePath]);

  if (error) {
    logger.warn("messaging.invalid_attachment_delete_failed", {
      userId: meta.userId,
      conversationId: meta.conversationId,
      reason: meta.reason,
      message: error.message,
    });
    return false;
  }

  logger.warn("messaging.attachment_rejected_and_deleted", {
    userId: meta.userId,
    conversationId: meta.conversationId,
    reason: meta.reason,
  });
  return true;
}

/**
 * Authoritative server-side verification for a private chat image uploaded to
 * `message-attachments`:
 * 1. Verifies strict `{conversationId}/{uploaderId}/msg-{uuid}.{jpg|png|webp}` path format.
 * 2. Prevents reuse of an already-attached storage path.
 * 3. Reads ONLY the leading 16 bytes via an authenticated Range request (SSRF-checked)
 *    to validate true JPEG/PNG/WebP magic bytes and exact byte size (<= 8 MB).
 * 4. Verifies the detected magic-byte MIME matches the storage path extension.
 * 5. Immediately deletes invalid, spoofed, empty, or oversized uploaded objects.
 */
export async function verifyUploadedMessageAttachment(params: {
  supabase: SupabaseClientType;
  conversationId: string;
  uploaderId: string;
  storagePath: string;
}): Promise<AttachmentVerificationResult> {
  const { supabase, conversationId, uploaderId, storagePath } = params;

  if (!isOwnedMessageAttachmentPath(conversationId, uploaderId, storagePath)) {
    return {
      ok: false,
      error: "Invalid attachment path.",
      deletedInvalidObject: false,
    };
  }

  // Never overwrite or delete an object already linked to an existing message
  const { data: existingRow, error: existingError } = await supabase
    .from("message_attachments")
    .select("id")
    .eq("storage_path", storagePath)
    .maybeSingle();

  if (existingError) {
    logger.warn("messaging.attachment_lookup_failed", {
      userId: uploaderId,
      conversationId,
      code: existingError.code,
    });
    return {
      ok: false,
      error: "Could not verify uploaded attachment.",
      deletedInvalidObject: false,
    };
  }

  if (existingRow) {
    return {
      ok: false,
      error: "This image is already attached to another message.",
      deletedInvalidObject: false,
    };
  }

  // Mint a short-lived signed URL under caller RLS so storage SELECT policy
  // verifies uploader ownership, conversation membership, and non-blocked state.
  const { data: signed, error: signError } = await supabase.storage
    .from(MESSAGE_ATTACHMENTS_BUCKET)
    .createSignedUrl(storagePath, INSPECTION_SIGNED_URL_TTL_SECONDS);

  if (signError || !signed?.signedUrl) {
    logger.warn("messaging.attachment_sign_for_verify_failed", {
      userId: uploaderId,
      conversationId,
      message: signError?.message ?? "missing_signed_url",
    });
    return {
      ok: false,
      error: "Uploaded image could not be found or verified.",
      deletedInvalidObject: false,
    };
  }

  if (!isTrustedSupabaseSignedUrl(signed.signedUrl)) {
    logger.warn("messaging.attachment_untrusted_signed_url", {
      userId: uploaderId,
      conversationId,
    });
    return {
      ok: false,
      error: "Attachment verification failed due to an unexpected storage origin.",
      deletedInvalidObject: false,
    };
  }

  let response: Response;
  try {
    response = await fetch(signed.signedUrl, {
      method: "GET",
      headers: {
        Range: `bytes=0-${MAGIC_BYTES_HEADER_LENGTH - 1}`,
      },
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(INSPECTION_FETCH_TIMEOUT_MS),
    });
  } catch (err) {
    const isTimeout =
      err instanceof Error &&
      (err.name === "TimeoutError" || err.name === "AbortError");
    logger.warn("messaging.attachment_fetch_failed", {
      userId: uploaderId,
      conversationId,
      timeout: isTimeout,
      reason: err instanceof Error ? err.message : "unknown",
    });
    return {
      ok: false,
      error: isTimeout
        ? "Image verification timed out. Please retry shortly."
        : "Could not inspect uploaded image.",
      deletedInvalidObject: false,
    };
  }

  if (response.status === 404) {
    try {
      await response.body?.cancel();
    } catch {
      // ignore cancel errors
    }
    return {
      ok: false,
      error: "Uploaded image was not found in storage.",
      deletedInvalidObject: false,
    };
  }

  // HTTP 416 Range Not Satisfiable on `bytes=0-15` indicates a confirmed 0-byte/empty object.
  if (response.status === 416) {
    try {
      await response.body?.cancel();
    } catch {
      // ignore cancel errors
    }
    const deleted = await deleteInvalidMessageAttachment(supabase, storagePath, {
      userId: uploaderId,
      conversationId,
      reason: "empty_file_range_416",
    });
    return {
      ok: false,
      error: "Uploaded image is empty and was removed.",
      deletedInvalidObject: deleted,
    };
  }

  // L-1: Never delete potentially valid user uploads on transient Storage outages or throttling
  if (response.status === 429 || response.status >= 500) {
    try {
      await response.body?.cancel();
    } catch {
      // ignore cancel errors
    }
    logger.warn("messaging.attachment_inspect_transient_error", {
      userId: uploaderId,
      conversationId,
      status: response.status,
    });
    return {
      ok: false,
      error:
        "Storage is temporarily busy while verifying your image. Please retry shortly.",
      deletedInvalidObject: false,
    };
  }

  if (response.status !== 206 && response.status !== 200) {
    try {
      await response.body?.cancel();
    } catch {
      // ignore cancel errors
    }
    logger.warn("messaging.attachment_inspect_denied", {
      userId: uploaderId,
      conversationId,
      status: response.status,
    });
    return {
      ok: false,
      error: "Uploaded image could not be verified.",
      deletedInvalidObject: false,
    };
  }

  let totalBytes = parseTotalBytesFromHeaders(response);

  // Abort before reading bytes if headers already report an oversized object
  if (totalBytes !== null && totalBytes > MAX_MESSAGE_IMAGE_BYTES) {
    try {
      await response.body?.cancel();
    } catch {
      // ignore
    }
    const deleted = await deleteInvalidMessageAttachment(supabase, storagePath, {
      userId: uploaderId,
      conversationId,
      reason: "exceeds_max_bytes_header",
    });
    return {
      ok: false,
      error: "Image exceeds the 8 MB limit and was removed.",
      deletedInvalidObject: deleted,
    };
  }

  const headBytes = await readLeadingBytes(response, MAGIC_BYTES_HEADER_LENGTH);

  // Fallback to storage metadata info() if Range/Content-Length did not provide size
  if (totalBytes === null) {
    const infoApi = supabase.storage.from(MESSAGE_ATTACHMENTS_BUCKET);
    if (typeof infoApi.info === "function") {
      try {
        const { data: meta, error: infoError } = await infoApi.info(storagePath);
        if (
          !infoError &&
          meta &&
          typeof meta.size === "number" &&
          Number.isFinite(meta.size)
        ) {
          totalBytes = meta.size;
        }
      } catch {
        // Treat info() transport failure as retryable unknown size below
      }
    }
  }

  // L-1R: If size could not be determined (e.g. HTTP 200 without Content-Length
  // and info() unavailable), return a retryable error WITHOUT deleting the upload.
  if (totalBytes === null) {
    logger.warn("messaging.attachment_size_unavailable", {
      userId: uploaderId,
      conversationId,
    });
    return {
      ok: false,
      error: "Could not verify image size right now. Please retry shortly.",
      deletedInvalidObject: false,
    };
  }

  // Only delete when invalid size (empty or > 8 MB) is positively confirmed
  if (totalBytes <= 0 || totalBytes > MAX_MESSAGE_IMAGE_BYTES) {
    const deleted = await deleteInvalidMessageAttachment(supabase, storagePath, {
      userId: uploaderId,
      conversationId,
      reason: totalBytes <= 0 ? "empty_file" : "exceeds_max_bytes",
    });
    return {
      ok: false,
      error: "Uploaded image failed size validation (max 8 MB) and was removed.",
      deletedInvalidObject: deleted,
    };
  }

  const detectedMime = detectImageMimeFromBytes(headBytes);
  if (!detectedMime) {
    const deleted = await deleteInvalidMessageAttachment(supabase, storagePath, {
      userId: uploaderId,
      conversationId,
      reason: "invalid_magic_bytes",
    });
    return {
      ok: false,
      error:
        "Uploaded file is not a valid JPEG, PNG, or WebP image and was removed.",
      deletedInvalidObject: deleted,
    };
  }

  const expectedExt = EXPECTED_EXT_BY_MIME[detectedMime];
  if (!storagePath.toLowerCase().endsWith(expectedExt)) {
    const deleted = await deleteInvalidMessageAttachment(supabase, storagePath, {
      userId: uploaderId,
      conversationId,
      reason: "extension_mime_mismatch",
    });
    return {
      ok: false,
      error:
        "Uploaded image format did not match the requested file type and was removed.",
      deletedInvalidObject: deleted,
    };
  }

  return {
    ok: true,
    value: {
      storagePath,
      detectedMime,
      byteSize: totalBytes,
    },
  };
}

/**
 * Batch-signs private chat attachment paths with a short-lived TTL under the
 * caller's verified session so Storage RLS enforces conversation membership,
 * non-blocked state, and non-deleted message rules.
 */
export async function signMessageAttachmentPaths(
  supabase: SupabaseClientType,
  paths: string[]
): Promise<Map<string, string>> {
  const signedMap = new Map<string, string>();
  const uniquePaths = Array.from(new Set(paths.filter(Boolean)));
  if (uniquePaths.length === 0) return signedMap;

  const { data } = await supabase.storage
    .from(MESSAGE_ATTACHMENTS_BUCKET)
    .createSignedUrls(uniquePaths, MESSAGE_ATTACHMENT_SIGNED_URL_TTL_SECONDS);

  for (const entry of data ?? []) {
    if (entry.path && entry.signedUrl) {
      signedMap.set(entry.path, entry.signedUrl);
    }
  }

  return signedMap;
}
