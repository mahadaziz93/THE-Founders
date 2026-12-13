import { AppShell, type ShellUserSummary } from "@/components/layout/app-shell";
import { signOutAction } from "@/features/auth/actions";
import { getCurrentUserProfile } from "@/features/profiles/queries";
import { getSuggestedFounders } from "@/features/network/queries";
import { SuggestedPeopleRail } from "@/features/network/components/suggested-people-rail";
import { getUnreadNotificationCount } from "@/features/notifications/queries";
import { getUnreadMessagesCount } from "@/features/messaging/queries";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { isSupabaseConfigured } from "@/lib/env";

async function getIncomingRequestCount(userId: string | null): Promise<number> {
  if (!isSupabaseConfigured() || !userId) return 0;
  const supabase = await createSupabaseServerClient();
  const { count, error } = await supabase
    .from("connections")
    .select("id", { count: "exact", head: true })
    .eq("addressee_id", userId)
    .eq("status", "pending");

  if (error) return 0;
  return count ?? 0;
}

export default async function PlatformLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const current = await getCurrentUserProfile();
  const userId = current?.userId ?? null;

  const [unreadNotifications, unreadMessages, pendingRequests, suggested] =
    await Promise.all([
      getUnreadNotificationCount(userId),
      getUnreadMessagesCount(userId),
      getIncomingRequestCount(userId),
      getSuggestedFounders(userId, 4),
    ]);

  const shellUser: ShellUserSummary | null = current
    ? {
        id: current.userId,
        username: current.profile.username,
        fullName: current.profile.full_name,
        headline: current.profile.headline,
        avatarUrl: current.avatarUrl,
        primaryRole: current.profile.primary_role,
        isVerified: current.profile.is_verified,
      }
    : null;

  return (
    <AppShell
      user={shellUser}
      unreadNotifications={unreadNotifications}
      unreadMessages={unreadMessages}
      pendingRequests={pendingRequests}
      signOutAction={signOutAction}
      rightRail={
        <SuggestedPeopleRail
          schemaReady={suggested.schemaReady}
          items={suggested.items}
        />
      }
    >
      {children}
    </AppShell>
  );
}
