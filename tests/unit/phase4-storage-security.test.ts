import { describe, expect, it } from "vitest";
import {
  buildMessageAttachmentPath,
  buildPitchDocumentPath,
  buildPrivateConversationTopic,
  detectPdfFromBytes,
  detectPitchDocumentMimeFromBytes,
  isOwnedMessageAttachmentPath,
  isOwnedPitchDocumentPath,
  MAX_MESSAGE_IMAGE_BYTES,
  MAX_PITCH_DOCUMENT_BYTES,
  MESSAGE_ATTACHMENT_SIGNED_URL_TTL_SECONDS,
  PITCH_DECK_SIGNED_URL_TTL_SECONDS,
  validateUploadedImage,
  validateUploadedPitchDocument,
} from "@/lib/supabase/storage";

const CONV_ID = "11111111-1111-4111-8111-111111111111";
const USER_ID = "22222222-2222-4222-8222-222222222222";
const OTHER_USER_ID = "33333333-3333-4333-8333-333333333333";
const PITCH_ID = "44444444-4444-4444-8444-444444444444";

function makePdfBytes(extraSize = 0): Uint8Array {
  const header = new Uint8Array([
    0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37, 0x0a, 0x25, 0xe2, 0xe3,
    0xcf, 0xd3, 0x0a, 0x00,
  ]);
  if (extraSize <= 0) return header;
  const full = new Uint8Array(header.length + extraSize);
  full.set(header, 0);
  return full;
}

function makePngBytes(extraSize = 0): Uint8Array {
  const header = new Uint8Array([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
    0x49, 0x48, 0x44, 0x52,
  ]);
  if (extraSize <= 0) return header;
  const full = new Uint8Array(header.length + extraSize);
  full.set(header, 0);
  return full;
}

function makeFakeFile(bytes: Uint8Array, name: string, type: string): File {
  return new File([Buffer.from(bytes)], name, { type });
}

describe("Phase 4 Private Storage, Magic Bytes & Realtime Topic Security", () => {
  it("enforces approved size limits and short-lived signed URL TTLs", () => {
    expect(MAX_MESSAGE_IMAGE_BYTES).toBe(8 * 1024 * 1024);
    expect(MAX_PITCH_DOCUMENT_BYTES).toBe(15 * 1024 * 1024);
    expect(MESSAGE_ATTACHMENT_SIGNED_URL_TTL_SECONDS).toBeLessThanOrEqual(600);
    expect(PITCH_DECK_SIGNED_URL_TTL_SECONDS).toBeLessThanOrEqual(300);
  });

  it("detects authentic PDF and image magic bytes while rejecting spoofed headers", () => {
    expect(detectPdfFromBytes(makePdfBytes())).toBe(true);
    expect(detectPitchDocumentMimeFromBytes(makePdfBytes())).toBe("application/pdf");
    expect(detectPitchDocumentMimeFromBytes(makePngBytes())).toBe("image/png");

    // HTML / script payload masquerading as PDF must be rejected
    const htmlSpoof = new TextEncoder().encode("<html><script>alert(1)</script></html>");
    expect(detectPdfFromBytes(htmlSpoof)).toBe(false);
    expect(detectPitchDocumentMimeFromBytes(htmlSpoof)).toBeNull();

    // SVG payload must be rejected
    const svgSpoof = new TextEncoder().encode("<svg xmlns='http://www.w3.org/2000/svg'></svg>");
    expect(detectPitchDocumentMimeFromBytes(svgSpoof)).toBeNull();
  });

  it("validates chat image uploads at 8 MB max and rejects spoofed or oversized files", async () => {
    const validPng = makeFakeFile(makePngBytes(64), "chart.png", "image/png");
    const okRes = await validateUploadedImage(validPng, "message");
    expect(okRes.ok).toBe(true);
    if (okRes.ok) {
      expect(okRes.value.mime).toBe("image/png");
      expect(okRes.value.ext).toBe("png");
    }

    // PDF disguised as image must be rejected for chat images
    const pdfAsImage = makeFakeFile(makePdfBytes(32), "deck.jpg", "image/jpeg");
    const spoofRes = await validateUploadedImage(pdfAsImage, "message");
    expect(spoofRes.ok).toBe(false);

    // Oversized (> 8 MB) chat image must be rejected
    const oversized = {
      size: MAX_MESSAGE_IMAGE_BYTES + 1,
      slice: () => new Blob([Buffer.from(makePngBytes())]),
    } as unknown as File;
    const sizeRes = await validateUploadedImage(oversized, "message");
    expect(sizeRes.ok).toBe(false);
  });

  it("validates Pitch Vault PDF/image uploads at 15 MB max and rejects spoofed or oversized files", async () => {
    const validPdf = makeFakeFile(makePdfBytes(128), "seed-deck.pdf", "application/pdf");
    const okRes = await validateUploadedPitchDocument(validPdf);
    expect(okRes.ok).toBe(true);
    if (okRes.ok) {
      expect(okRes.value.mime).toBe("application/pdf");
      expect(okRes.value.ext).toBe("pdf");
    }

    // Plain text renamed to .pdf must be rejected
    const spoofedPdf = makeFakeFile(
      new TextEncoder().encode("Not a real PDF file at all"),
      "fake.pdf",
      "application/pdf"
    );
    const spoofRes = await validateUploadedPitchDocument(spoofedPdf);
    expect(spoofRes.ok).toBe(false);

    // Oversized (> 15 MB) pitch deck must be rejected
    const oversized = {
      size: MAX_PITCH_DOCUMENT_BYTES + 1,
      slice: () => new Blob([Buffer.from(makePdfBytes())]),
    } as unknown as File;
    const sizeRes = await validateUploadedPitchDocument(oversized);
    expect(sizeRes.ok).toBe(false);
  });

  it("enforces strict UUID ownership and rejects path traversal on message attachment paths", () => {
    const validPath = buildMessageAttachmentPath(CONV_ID, USER_ID, "image/webp");
    expect(isOwnedMessageAttachmentPath(CONV_ID, USER_ID, validPath)).toBe(true);
    expect(isOwnedMessageAttachmentPath(CONV_ID, OTHER_USER_ID, validPath)).toBe(false);
    expect(isOwnedMessageAttachmentPath(PITCH_ID, USER_ID, validPath)).toBe(false);

    expect(
      isOwnedMessageAttachmentPath(
        CONV_ID,
        USER_ID,
        `${CONV_ID}/${USER_ID}/../${OTHER_USER_ID}/msg-55555555-5555-4555-8555-555555555555.png`
      )
    ).toBe(false);
    expect(
      isOwnedMessageAttachmentPath(
        CONV_ID,
        USER_ID,
        `${CONV_ID}/${USER_ID}/msg-55555555-5555-4555-8555-555555555555.pdf`
      )
    ).toBe(false);
    expect(() => buildMessageAttachmentPath("../bad", USER_ID, "image/png")).toThrow();
  });

  it("enforces strict UUID ownership and rejects traversal or invalid extensions on pitch deck paths", () => {
    const validPath = buildPitchDocumentPath(USER_ID, PITCH_ID, "application/pdf");
    expect(isOwnedPitchDocumentPath(USER_ID, PITCH_ID, validPath)).toBe(true);
    expect(isOwnedPitchDocumentPath(OTHER_USER_ID, PITCH_ID, validPath)).toBe(false);
    expect(isOwnedPitchDocumentPath(USER_ID, CONV_ID, validPath)).toBe(false);

    expect(
      isOwnedPitchDocumentPath(
        USER_ID,
        PITCH_ID,
        `${USER_ID}/${PITCH_ID}/deck-55555555-5555-4555-8555-555555555555.svg`
      )
    ).toBe(false);
    expect(
      isOwnedPitchDocumentPath(
        USER_ID,
        PITCH_ID,
        `${USER_ID}/${PITCH_ID}/../deck-55555555-5555-4555-8555-555555555555.pdf`
      )
    ).toBe(false);
    expect(() => buildPitchDocumentPath("not-a-uuid", PITCH_ID, "application/pdf")).toThrow();
  });

  it("builds private conversation-scoped Realtime topics and rejects non-UUID or global topic attempts", () => {
    expect(buildPrivateConversationTopic(CONV_ID)).toBe(`conversation:${CONV_ID}`);
    expect(buildPrivateConversationTopic(CONV_ID.toUpperCase())).toBe(
      `conversation:${CONV_ID}`
    );
    expect(() => buildPrivateConversationTopic("founders")).toThrow();
    expect(() => buildPrivateConversationTopic("presence:founders")).toThrow();
    expect(() => buildPrivateConversationTopic(`${CONV_ID}/extra`)).toThrow();
  });
});
