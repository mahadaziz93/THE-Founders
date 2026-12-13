import "server-only";

import { getPublicEnv } from "@/lib/env";
import { logger } from "@/lib/logger";
import type { createSupabaseServerClient } from "@/lib/supabase/server";
import {
  detectPitchDocumentMimeFromBytes,
  isOwnedPitchDocumentPath,
  MAX_PITCH_DOCUMENT_BYTES,
  PITCH_DECKS_BUCKET,
  PITCH_DECK_SIGNED_URL_TTL_SECONDS,
  type AllowedPitchDocumentMime,
} from "@/lib/supabase/storage";
import type { SignedPitchDocumentDownload } from "./types";

type SupabaseClientType = Awaited<ReturnType<typeof createSupabaseServerClient>>;

const MAGIC_BYTES_HEADER_LENGTH = 16;
const INSPECTION_SIGNED_URL_TTL_SECONDS = 60;
const INSPECTION_FETCH_TIMEOUT_MS = 10_000;

const EXPECTED_EXT_BY_MIME: Record<AllowedPitchDocumentMime, string> = {
  "application/pdf": ".pdf",
  "image/jpeg": ".jpg",
  "image/png": ".png",
  "image/webp": ".webp",
};

export interface VerifiedUploadedPitchDocument {
  storagePath: string;
  detectedMime: AllowedPitchDocumentMime;
  byteSize: number;
}

export type PitchDocumentVerificationResult =
  | { ok: true; value: VerifiedUploadedPitchDocument }
  | { ok: false; error: string; deletedInvalidObject: boolean };

export type AuditedPitchDownloadResult =
  | { ok: true; value: SignedPitchDocumentDownload }
  | { ok: false; error: string };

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

function toAllowedPitchDocumentMime(mime: string): AllowedPitchDocumentMime {
  if (
    mime === "application/pdf" ||
    mime === "image/jpeg" ||
    mime === "image/png" ||
    mime === "image/webp"
  ) {
    return mime;
  }
  return "application/pdf";
}

export async function deleteInvalidPitchDocument(
  supabase: SupabaseClientType,
  storagePath: string,
  meta: { founderId: string; pitchId: string; reason: string }
): Promise<boolean> {
  const { error } = await supabase.storage
    .from(PITCH_DECKS_BUCKET)
    .remove([storagePath]);

  if (error) {
    logger.warn("pitches.invalid_document_delete_failed", {
      userId: meta.founderId,
      pitchId: meta.pitchId,
      reason: meta.reason,
      message: error.message,
    });
    return false;
  }

  logger.warn("pitches.document_rejected_and_deleted", {
    userId: meta.founderId,
    pitchId: meta.pitchId,
    reason: meta.reason,
  });
  return true;
}

/**
 * Authoritative server-side verification for a private pitch document uploaded
 * to `pitch-decks`:
 * 1. Verifies strict `{founderId}/{pitchId}/deck-{uuid}.{pdf|jpg|png|webp}` path format.
 * 2. Prevents reuse or deletion of an already-attached pitch document path.
 * 3. Reads ONLY the leading 16 bytes via an authenticated Range request
 *    (SSRF origin-verified) to validate true PDF / JPEG / PNG / WebP magic bytes
 *    and exact byte size (1 byte .. 15 MB).
 * 4. Verifies the detected magic-byte MIME matches the storage path extension.
 * 5. Deletes confirmed-invalid, spoofed, empty, or oversized objects while
 *    preserving uploads on transient Storage outages or unknown-size errors.
 */
export async function verifyUploadedPitchDocument(params: {
  supabase: SupabaseClientType;
  founderId: string;
  pitchId: string;
  storagePath: string;
}): Promise<PitchDocumentVerificationResult> {
  const { supabase, founderId, pitchId, storagePath } = params;

  if (!isOwnedPitchDocumentPath(founderId, pitchId, storagePath)) {
    return {
      ok: false,
      error: "Invalid pitch document path.",
      deletedInvalidObject: false,
    };
  }

  // Never overwrite, reuse, or delete an object already linked to a pitch document
  const { data: existingRow, error: existingError } = await supabase
    .from("pitch_documents")
    .select("id")
    .eq("storage_path", storagePath)
    .maybeSingle();

  if (existingError) {
    logger.warn("pitches.document_lookup_failed", {
      userId: founderId,
      pitchId,
      code: existingError.code,
    });
    return {
      ok: false,
      error: "Could not verify uploaded pitch document.",
      deletedInvalidObject: false,
    };
  }

  if (existingRow) {
    return {
      ok: false,
      error: "This file is already attached to a pitch.",
      deletedInvalidObject: false,
    };
  }

  // Mint a short-lived signed URL under caller RLS so Storage SELECT policy
  // verifies founder ownership and pitch visibility.
  const { data: signed, error: signError } = await supabase.storage
    .from(PITCH_DECKS_BUCKET)
    .createSignedUrl(storagePath, INSPECTION_SIGNED_URL_TTL_SECONDS);

  if (signError || !signed?.signedUrl) {
    logger.warn("pitches.document_sign_for_verify_failed", {
      userId: founderId,
      pitchId,
      message: signError?.message ?? "missing_signed_url",
    });
    return {
      ok: false,
      error: "Uploaded pitch document could not be found or verified.",
      deletedInvalidObject: false,
    };
  }

  if (!isTrustedSupabaseSignedUrl(signed.signedUrl)) {
    logger.warn("pitches.document_untrusted_signed_url", {
      userId: founderId,
      pitchId,
    });
    return {
      ok: false,
      error:
        "Document verification failed due to an unexpected storage origin.",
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
    logger.warn("pitches.document_fetch_failed", {
      userId: founderId,
      pitchId,
      timeout: isTimeout,
      reason: err instanceof Error ? err.message : "unknown",
    });
    return {
      ok: false,
      error: isTimeout
        ? "Timed out while verifying uploaded pitch document. Please retry shortly."
        : "Could not inspect uploaded pitch document.",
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
      error: "Uploaded pitch document was not found in storage.",
      deletedInvalidObject: false,
    };
  }

  // HTTP 416 Range Not Satisfiable on `bytes=0-15` indicates a confirmed 0-byte object.
  if (response.status === 416) {
    try {
      await response.body?.cancel();
    } catch {
      // ignore cancel errors
    }
    const deleted = await deleteInvalidPitchDocument(supabase, storagePath, {
      founderId,
      pitchId,
      reason: "empty_file_range_416",
    });
    return {
      ok: false,
      error: "Uploaded pitch document is empty and was removed.",
      deletedInvalidObject: deleted,
    };
  }

  // Never delete potentially valid user uploads on transient Storage outages/throttling
  if (response.status === 429 || response.status >= 500) {
    try {
      await response.body?.cancel();
    } catch {
      // ignore cancel errors
    }
    logger.warn("pitches.document_inspect_transient_error", {
      userId: founderId,
      pitchId,
      status: response.status,
    });
    return {
      ok: false,
      error:
        "Storage is temporarily busy while verifying your document. Please retry shortly.",
      deletedInvalidObject: false,
    };
  }

  if (response.status !== 206 && response.status !== 200) {
    try {
      await response.body?.cancel();
    } catch {
      // ignore cancel errors
    }
    logger.warn("pitches.document_inspect_denied", {
      userId: founderId,
      pitchId,
      status: response.status,
    });
    return {
      ok: false,
      error: "Uploaded pitch document could not be verified.",
      deletedInvalidObject: false,
    };
  }

  let totalBytes = parseTotalBytesFromHeaders(response);

  // Abort before reading bytes if headers already report an oversized object
  if (totalBytes !== null && totalBytes > MAX_PITCH_DOCUMENT_BYTES) {
    try {
      await response.body?.cancel();
    } catch {
      // ignore cancel errors
    }
    const deleted = await deleteInvalidPitchDocument(supabase, storagePath, {
      founderId,
      pitchId,
      reason: "exceeds_max_bytes_header",
    });
    return {
      ok: false,
      error: "Pitch document exceeds the 15 MB limit and was removed.",
      deletedInvalidObject: deleted,
    };
  }

  const headBytes = await readLeadingBytes(response, MAGIC_BYTES_HEADER_LENGTH);

  // Fallback to storage metadata info() if Range/Content-Length did not provide size
  if (totalBytes === null) {
    const infoApi = supabase.storage.from(PITCH_DECKS_BUCKET);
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

  // If size remains unknown, return a retryable error WITHOUT deleting the upload
  if (totalBytes === null) {
    logger.warn("pitches.document_size_unavailable", {
      userId: founderId,
      pitchId,
    });
    return {
      ok: false,
      error: "Could not verify document size right now. Please retry shortly.",
      deletedInvalidObject: false,
    };
  }

  // Only delete when invalid size (empty or > 15 MB) is positively confirmed
  if (totalBytes <= 0 || totalBytes > MAX_PITCH_DOCUMENT_BYTES) {
    const deleted = await deleteInvalidPitchDocument(supabase, storagePath, {
      founderId,
      pitchId,
      reason: totalBytes <= 0 ? "empty_file" : "exceeds_max_bytes",
    });
    return {
      ok: false,
      error:
        "Uploaded pitch document failed size validation (max 15 MB) and was removed.",
      deletedInvalidObject: deleted,
    };
  }

  const detectedMime = detectPitchDocumentMimeFromBytes(headBytes);
  if (!detectedMime) {
    const deleted = await deleteInvalidPitchDocument(supabase, storagePath, {
      founderId,
      pitchId,
      reason: "invalid_magic_bytes",
    });
    return {
      ok: false,
      error:
        "Uploaded file is not a valid PDF, JPEG, PNG, or WebP document and was removed.",
      deletedInvalidObject: deleted,
    };
  }

  const expectedExt = EXPECTED_EXT_BY_MIME[detectedMime];
  if (!storagePath.toLowerCase().endsWith(expectedExt)) {
    const deleted = await deleteInvalidPitchDocument(supabase, storagePath, {
      founderId,
      pitchId,
      reason: "extension_mime_mismatch",
    });
    return {
      ok: false,
      error:
        "Uploaded document format did not match the requested file type and was removed.",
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
 * Authorizes, audits, and mints a short-lived (5 minute) signed download URL
 * for a private pitch document under the caller's verified session.
 *
 * Security order is strictly fail-closed:
 * 1. Calls `log_pitch_document_access(p_document_id)` RPC FIRST, which checks
 *    `private.can_download_pitch_document()` (immediately rejecting revoked,
 *    declined, pending, expired, blocked, suspended, or non-grantee callers)
 *    and records an immutable `audit_logs` entry.
 * 2. Only when the RPC returns `true` does it read `pitch_documents` and mint
 *    a signed Storage URL (independently double-enforced by Storage RLS).
 */
export async function issueAuditedPitchDocumentDownloadUrl(params: {
  supabase: SupabaseClientType;
  viewerId: string;
  documentId: string;
}): Promise<AuditedPitchDownloadResult> {
  const { supabase, viewerId, documentId } = params;

  const { data: allowed, error: auditError } = await supabase.rpc(
    "log_pitch_document_access",
    { p_document_id: documentId }
  );

  if (auditError || allowed !== true) {
    logger.warn("pitches.document_download_denied", {
      userId: viewerId,
      documentId,
      code: auditError?.code ?? "denied",
    });
    return {
      ok: false,
      error: "You do not have access to download this document.",
    };
  }

  const { data: doc, error: docError } = await supabase
    .from("pitch_documents")
    .select("id, pitch_id, storage_path, file_name, mime_type")
    .eq("id", documentId)
    .maybeSingle();

  if (docError || !doc) {
    logger.warn("pitches.document_metadata_missing_after_auth", {
      userId: viewerId,
      documentId,
      code: docError?.code,
    });
    return {
      ok: false,
      error: "You do not have access to download this document.",
    };
  }

  const { data: signed, error: signError } = await supabase.storage
    .from(PITCH_DECKS_BUCKET)
    .createSignedUrl(doc.storage_path, PITCH_DECK_SIGNED_URL_TTL_SECONDS, {
      download: doc.file_name,
    });

  if (signError || !signed?.signedUrl || !isTrustedSupabaseSignedUrl(signed.signedUrl)) {
    logger.warn("pitches.document_download_sign_failed", {
      userId: viewerId,
      documentId,
      pitchId: doc.pitch_id,
      message: signError?.message ?? "invalid_signed_url",
    });
    return {
      ok: false,
      error: "Could not generate a download link right now. Please try again.",
    };
  }

  return {
    ok: true,
    value: {
      documentId: doc.id,
      pitchId: doc.pitch_id,
      fileName: doc.file_name,
      mimeType: toAllowedPitchDocumentMime(doc.mime_type),
      signedUrl: signed.signedUrl,
      expiresInSeconds: PITCH_DECK_SIGNED_URL_TTL_SECONDS,
    },
  };
}
