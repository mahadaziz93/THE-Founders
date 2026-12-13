export const AVATAR_BUCKET = "avatars";
export const POST_MEDIA_BUCKET = "post-media";
export const MESSAGE_ATTACHMENTS_BUCKET = "message-attachments";
export const PITCH_DECKS_BUCKET = "pitch-decks";

export const MAX_AVATAR_BYTES = 5 * 1024 * 1024; // 5 MB
export const MAX_COVER_BYTES = 8 * 1024 * 1024; // 8 MB
export const MAX_POST_IMAGE_BYTES = 8 * 1024 * 1024; // 8 MB per post image
export const MAX_POST_IMAGES = 10;
export const MAX_MESSAGE_IMAGE_BYTES = 8 * 1024 * 1024; // 8 MB per chat image
export const MAX_MESSAGE_ATTACHMENTS = 4;
export const MAX_PITCH_DOCUMENT_BYTES = 15 * 1024 * 1024; // 15 MB per pitch deck / doc
export const MAX_PITCH_DOCUMENTS = 5;

export const POST_MEDIA_SIGNED_URL_TTL_SECONDS = 600; // 10 minutes
export const MESSAGE_ATTACHMENT_SIGNED_URL_TTL_SECONDS = 600; // 10 minutes
export const PITCH_DECK_SIGNED_URL_TTL_SECONDS = 300; // 5 minutes

export const ALLOWED_IMAGE_MIME_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
] as const;

export const ALLOWED_PITCH_DOCUMENT_MIME_TYPES = [
  "application/pdf",
  "image/jpeg",
  "image/png",
  "image/webp",
] as const;

export type AllowedImageMime = (typeof ALLOWED_IMAGE_MIME_TYPES)[number];
export type AllowedPitchDocumentMime =
  (typeof ALLOWED_PITCH_DOCUMENT_MIME_TYPES)[number];

const MIME_TO_EXT: Record<AllowedImageMime, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
};

const PITCH_MIME_TO_EXT: Record<AllowedPitchDocumentMime, string> = {
  "application/pdf": "pdf",
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
};

const STRICT_UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * Inspects leading file magic bytes to verify the true image format,
 * preventing spoofed MIME headers or polyglot uploads.
 */
export function detectImageMimeFromBytes(
  bytes: Uint8Array
): AllowedImageMime | null {
  if (bytes.length < 12) return null;

  // JPEG: FF D8 FF
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "image/jpeg";
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return "image/png";
  }

  // WebP: RIFF....WEBP
  if (
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return "image/webp";
  }

  return null;
}

export function detectPdfFromBytes(bytes: Uint8Array): boolean {
  if (bytes.length < 5) return false;
  // PDF header magic bytes: "%PDF-" (25 50 44 46 2D)
  return (
    bytes[0] === 0x25 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x44 &&
    bytes[3] === 0x46 &&
    bytes[4] === 0x2d
  );
}

/**
 * Inspects leading file magic bytes to detect an allowed Pitch Vault document
 * format (PDF, JPEG, PNG, or WebP), rejecting spoofed MIME headers.
 */
export function detectPitchDocumentMimeFromBytes(
  bytes: Uint8Array
): AllowedPitchDocumentMime | null {
  if (detectPdfFromBytes(bytes)) {
    return "application/pdf";
  }
  return detectImageMimeFromBytes(bytes);
}

export interface ValidatedImageFile {
  mime: AllowedImageMime;
  ext: string;
  size: number;
}

export interface ValidatedPitchDocumentFile {
  mime: AllowedPitchDocumentMime;
  ext: string;
  size: number;
}

export async function validateUploadedImage(
  file: File,
  kind: "avatar" | "cover" | "post" | "message"
): Promise<{ ok: true; value: ValidatedImageFile } | { ok: false; error: string }> {
  const maxBytes =
    kind === "avatar"
      ? MAX_AVATAR_BYTES
      : kind === "cover"
        ? MAX_COVER_BYTES
        : kind === "message"
          ? MAX_MESSAGE_IMAGE_BYTES
          : MAX_POST_IMAGE_BYTES;
  if (file.size <= 0) {
    return { ok: false, error: "File is empty." };
  }
  if (file.size > maxBytes) {
    const maxMb = Math.round(maxBytes / (1024 * 1024));
    return { ok: false, error: `File exceeds the ${maxMb} MB limit.` };
  }

  const head = new Uint8Array(await file.slice(0, 16).arrayBuffer());
  const detectedMime = detectImageMimeFromBytes(head);

  if (!detectedMime) {
    return {
      ok: false,
      error: "Unsupported image format. Please upload a JPEG, PNG, or WebP image.",
    };
  }

  return {
    ok: true,
    value: {
      mime: detectedMime,
      ext: MIME_TO_EXT[detectedMime],
      size: file.size,
    },
  };
}

export async function validateUploadedPitchDocument(
  file: File
): Promise<
  | { ok: true; value: ValidatedPitchDocumentFile }
  | { ok: false; error: string }
> {
  if (file.size <= 0) {
    return { ok: false, error: "Document file is empty." };
  }
  if (file.size > MAX_PITCH_DOCUMENT_BYTES) {
    return { ok: false, error: "Pitch document exceeds the 15 MB limit." };
  }

  const head = new Uint8Array(await file.slice(0, 16).arrayBuffer());
  const detectedMime = detectPitchDocumentMimeFromBytes(head);

  if (!detectedMime) {
    return {
      ok: false,
      error:
        "Unsupported document format. Upload a PDF deck or JPEG, PNG, or WebP image.",
    };
  }

  return {
    ok: true,
    value: {
      mime: detectedMime,
      ext: PITCH_MIME_TO_EXT[detectedMime],
      size: file.size,
    },
  };
}

/**
 * Generates a collision-resistant, path-traversal-safe storage key
 * aligned with our RLS folder rule: `{userId}/{kind}-{uuid}.{ext}`.
 */
export function buildUserMediaPath(
  userId: string,
  kind: "avatar" | "cover" | "post",
  ext: string
): string {
  const safeUserId = userId.replace(/[^a-zA-Z0-9-]/g, "");
  const safeExt = ext.replace(/[^a-z0-9]/gi, "").toLowerCase();
  return `${safeUserId}/${kind}-${crypto.randomUUID()}.${safeExt}`;
}

/**
 * Generates a strict conversation-scoped private chat attachment path matching
 * PostgreSQL `msg_attach_path_owner_format`:
 * `{conversationId}/{uploaderId}/msg-{uuid}.{jpg|png|webp}`
 */
export function buildMessageAttachmentPath(
  conversationId: string,
  uploaderId: string,
  mime: AllowedImageMime
): string {
  const conv = conversationId.toLowerCase();
  const user = uploaderId.toLowerCase();
  if (!STRICT_UUID_PATTERN.test(conv) || !STRICT_UUID_PATTERN.test(user)) {
    throw new Error("Invalid UUID for message attachment path.");
  }
  return `${conv}/${user}/msg-${crypto.randomUUID()}.${MIME_TO_EXT[mime]}`;
}

/**
 * Generates a strict pitch-scoped private deck path matching PostgreSQL
 * `pitch_docs_path_owner_format`:
 * `{founderId}/{pitchId}/deck-{uuid}.{pdf|jpg|png|webp}`
 */
export function buildPitchDocumentPath(
  founderId: string,
  pitchId: string,
  mime: AllowedPitchDocumentMime
): string {
  const user = founderId.toLowerCase();
  const pitch = pitchId.toLowerCase();
  if (!STRICT_UUID_PATTERN.test(user) || !STRICT_UUID_PATTERN.test(pitch)) {
    throw new Error("Invalid UUID for pitch document path.");
  }
  return `${user}/${pitch}/deck-${crypto.randomUUID()}.${PITCH_MIME_TO_EXT[mime]}`;
}

/**
 * Verifies a post media storage key strictly belongs to `userId` and matches
 * the PostgreSQL `post_media_path_owner_format` constraint.
 */
export function isOwnedPostMediaPath(userId: string, storagePath: string): boolean {
  const safeUserId = userId.toLowerCase();
  if (!STRICT_UUID_PATTERN.test(safeUserId)) {
    return false;
  }
  const escaped = safeUserId.replace(/-/g, "\\-");
  const pattern = new RegExp(
    `^${escaped}/post-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\\.(jpg|png|webp)$`
  );
  return pattern.test(storagePath);
}

/**
 * Verifies a message attachment storage key strictly matches the conversation
 * and uploader UUIDs enforced by PostgreSQL `msg_attach_path_owner_format`.
 */
export function isOwnedMessageAttachmentPath(
  conversationId: string,
  uploaderId: string,
  storagePath: string
): boolean {
  const safeConv = conversationId.toLowerCase();
  const safeUser = uploaderId.toLowerCase();
  if (!STRICT_UUID_PATTERN.test(safeConv) || !STRICT_UUID_PATTERN.test(safeUser)) {
    return false;
  }
  const escapedConv = safeConv.replace(/-/g, "\\-");
  const escapedUser = safeUser.replace(/-/g, "\\-");
  const pattern = new RegExp(
    `^${escapedConv}/${escapedUser}/msg-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\\.(jpg|png|webp)$`
  );
  return pattern.test(storagePath);
}

/**
 * Verifies a pitch deck storage key strictly matches the founder and pitch
 * UUIDs enforced by PostgreSQL `pitch_docs_path_owner_format`.
 */
export function isOwnedPitchDocumentPath(
  founderId: string,
  pitchId: string,
  storagePath: string
): boolean {
  const safeUser = founderId.toLowerCase();
  const safePitch = pitchId.toLowerCase();
  if (!STRICT_UUID_PATTERN.test(safeUser) || !STRICT_UUID_PATTERN.test(safePitch)) {
    return false;
  }
  const escapedUser = safeUser.replace(/-/g, "\\-");
  const escapedPitch = safePitch.replace(/-/g, "\\-");
  const pattern = new RegExp(
    `^${escapedUser}/${escapedPitch}/deck-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\\.(pdf|jpg|png|webp)$`
  );
  return pattern.test(storagePath);
}

/**
 * Builds the canonical private Realtime channel topic name authorized by
 * `realtime.messages` RLS policies (`conversation:<uuid>`).
 */
export function buildPrivateConversationTopic(conversationId: string): string {
  const normalized = conversationId.toLowerCase();
  if (!STRICT_UUID_PATTERN.test(normalized)) {
    throw new Error("Invalid conversation ID for Realtime topic.");
  }
  return `conversation:${normalized}`;
}

export function getPublicStorageUrl(
  bucket: string,
  path: string | null | undefined
): string | null {
  if (!path) return null;
  if (path.startsWith("http://") || path.startsWith("https://")) {
    return path;
  }
  const baseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  if (!baseUrl || baseUrl.includes("YOUR_PROJECT_REF")) return null;
  const cleanBase = baseUrl.replace(/\/$/, "");
  const cleanPath = path.replace(/^\/+/, "");
  return `${cleanBase}/storage/v1/object/public/${bucket}/${cleanPath}`;
}
