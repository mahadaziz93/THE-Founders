import type { Metadata } from "next";
import Link from "next/link";
import { getCurrentUserProfile } from "@/features/profiles/queries";
import { getNetworkSnapshot } from "@/features/network/queries";
import { NetworkHub } from "@/features/network/components/network-hub";
import { Panel, PanelBody } from "@/components/ui/surface";
import { Button } from "@/components/ui/button";

export const metadata: Metadata = {
  title: "Network",
};

export default async function NetworkPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string }>;
}) {
  const [current, params] = await Promise.all([
    getCurrentUserProfile(),
    searchParams,
  ]);

  if (!current) {
    return (
      <Panel>
        <PanelBody className="space-y-3">
          <p className="text-sm text-ink-muted">
            Sign in with an active Supabase schema to access your founder
            network, connections, and invitations.
          </p>
          <Button asChild size="sm">
            <Link href="/login">Sign in</Link>
          </Button>
        </PanelBody>
      </Panel>
    );
  }

  const snapshot = await getNetworkSnapshot(current.userId);
  const allowedTabs = [
    "connections",
    "requests",
    "followers",
    "following",
    "discover",
  ];
  const defaultTab =
    params.tab && allowedTabs.includes(params.tab)
      ? params.tab
      : snapshot.incomingRequests.length > 0
        ? "requests"
        : "connections";

  return (
    <NetworkHub
      viewerId={current.userId}
      snapshot={snapshot}
      defaultTab={defaultTab}
    />
  );
}
