/**
 * Pluggable VideoProvider contract for Phase 3 Reels & Video Pipeline.
 * Phase 1 defines the clean boundary so MVP Supabase Storage uploads can
 * transition seamlessly to Cloudflare Stream or Mux HLS adaptive playback.
 */
export interface UploadIntentInput {
  userId: string;
  postId: string;
  mimeType: string;
  maxBytes: number;
}

export interface UploadIntentResult {
  provider: "supabase_storage" | "cloudflare_stream" | "mux";
  assetId: string;
  uploadUrl: string;
  storagePath?: string;
  expiresAt: string;
}

export interface PlaybackDescriptor {
  playbackUrl: string;
  thumbnailUrl: string | null;
  protocol: "mp4" | "hls";
  status: "processing" | "ready" | "failed";
}

export interface VideoProvider {
  readonly name: UploadIntentResult["provider"];
  createUploadIntent(input: UploadIntentInput): Promise<UploadIntentResult>;
  getPlaybackDescriptor(assetId: string): Promise<PlaybackDescriptor>;
}
