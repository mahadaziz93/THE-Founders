"use client";

import * as React from "react";

const emptySubscribe = () => () => {};

/**
 * Returns `false` during SSR and the initial client hydration pass, then `true`
 * on the client immediately after hydration completes. Enables deterministic
 * UTC timestamp rendering on SSR/hydration followed by browser-local formatting
 * without React hydration mismatches or warning suppression.
 */
export function useIsHydrated(): boolean {
  return React.useSyncExternalStore(
    emptySubscribe,
    () => true,
    () => false
  );
}
