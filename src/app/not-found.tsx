import Link from "next/link";
import { Compass } from "lucide-react";
import { Button } from "@/components/ui/button";

export default function NotFound() {
  return (
    <main className="flex min-h-[75vh] flex-col items-center justify-center px-4 text-center">
      <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-accent-soft text-accent">
        <Compass className="h-7 w-7" />
      </div>
      <h1 className="mt-5 font-display text-2xl font-bold tracking-tight text-ink">
        Page not found
      </h1>
      <p className="mt-2 max-w-md text-sm text-ink-muted">
        The founder profile, startup, or route you requested does not exist or
        may have restricted visibility.
      </p>
      <div className="mt-6 flex items-center gap-3">
        <Button asChild>
          <Link href="/feed">Go to Feed</Link>
        </Button>
        <Button asChild tone="outline">
          <Link href="/">Back Home</Link>
        </Button>
      </div>
    </main>
  );
}
