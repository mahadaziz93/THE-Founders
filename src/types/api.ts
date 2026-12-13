export interface CursorMeta {
  nextCursor: string | null;
  hasMore: boolean;
}

export interface ApiErrorPayload {
  code: string;
  message: string;
  details?: unknown;
  requestId: string;
}

export type ApiResponse<T> =
  | { data: T; meta?: CursorMeta; error: null }
  | { data: null; error: ApiErrorPayload };

export type ActionResult<T = undefined> =
  | { ok: true; data: T; message?: string }
  | {
      ok: false;
      error: string;
      fieldErrors?: Record<string, string[] | undefined>;
    };
