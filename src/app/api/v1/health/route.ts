import { NextResponse } from "next/server";
import { isSupabaseConfigured } from "@/lib/env";

export async function GET() {
  const requestId = crypto.randomUUID();

  return NextResponse.json(
    {
      data: {
        status: "ok",
        service: "the-founders",
        phase: 1,
        supabaseConfigured: isSupabaseConfigured(),
        timestamp: new Date().toISOString(),
      },
      error: null,
    },
    {
      status: 200,
      headers: {
        "Cache-Control": "no-store",
        "x-request-id": requestId,
      },
    }
  );
}
