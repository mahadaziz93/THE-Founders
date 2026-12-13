"use client";

import * as React from "react";
import { AlertCircle } from "lucide-react";
import { Button } from "@/components/ui/button";

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  React.useEffect(() => {
    console.error("App boundary error:", error.digest ?? "client-error");
  }, [error]);

  return (
    <main className="flex min-h-[75vh] flex-col items-center justify-center px-4 text-center">
      <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-danger/10 text-danger">
        <AlertCircle className="h-7 w-7" />
      </div>
      <h1 className="mt-5 font-display text-2xl font-bold text-ink">
        Something went wrong
      </h1>
      <p className="mt-2 max-w-md text-sm text-ink-muted">
        An unexpected error occurred while loading this page. Try again or
        return to the home screen.
      </p>
      <div className="mt-6 flex items-center gap-3">
        <Button type="button" onClick={reset}>
          Try again
        </Button>
      </div>
    </main>
  );
}
