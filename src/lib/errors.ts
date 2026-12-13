import { NextResponse } from "next/server";
import type { ApiResponse } from "@/types/api";
import { logger } from "./logger";

export class AppError extends Error {
  readonly code: string;
  readonly status: number;
  readonly details?: unknown;

  constructor(
    code: string,
    message: string,
    status = 400,
    details?: unknown
  ) {
    super(message);
    this.name = "AppError";
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

export class UnauthorizedError extends AppError {
  constructor(message = "Authentication required.") {
    super("UNAUTHORIZED", message, 401);
  }
}

export class ForbiddenError extends AppError {
  constructor(message = "You do not have permission to perform this action.") {
    super("FORBIDDEN", message, 403);
  }
}

export class NotFoundError extends AppError {
  constructor(message = "Requested resource was not found.") {
    super("NOT_FOUND", message, 404);
  }
}

export class ValidationError extends AppError {
  constructor(message = "Invalid input provided.", details?: unknown) {
    super("VALIDATION_ERROR", message, 422, details);
  }
}

export class RateLimitError extends AppError {
  readonly retryAfterSeconds: number;

  constructor(retryAfterSeconds = 60) {
    super(
      "RATE_LIMITED",
      "Too many requests. Please slow down and try again.",
      429
    );
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

export function toApiErrorResponse(
  err: unknown,
  requestId: string
): NextResponse<ApiResponse<never>> {
  if (err instanceof RateLimitError) {
    return NextResponse.json(
      {
        data: null,
        error: {
          code: err.code,
          message: err.message,
          requestId,
        },
      },
      {
        status: err.status,
        headers: {
          "Retry-After": String(err.retryAfterSeconds),
          "x-request-id": requestId,
        },
      }
    );
  }

  if (err instanceof AppError) {
    return NextResponse.json(
      {
        data: null,
        error: {
          code: err.code,
          message: err.message,
          details: err.details,
          requestId,
        },
      },
      { status: err.status, headers: { "x-request-id": requestId } }
    );
  }

  logger.error("api.unhandled_error", {
    requestId,
    errorName: err instanceof Error ? err.name : "UnknownError",
    errorMessage: err instanceof Error ? err.message : String(err),
  });

  return NextResponse.json(
    {
      data: null,
      error: {
        code: "INTERNAL_ERROR",
        message: "An unexpected error occurred.",
        requestId,
      },
    },
    { status: 500, headers: { "x-request-id": requestId } }
  );
}
