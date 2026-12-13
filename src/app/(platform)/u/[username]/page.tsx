import type { Metadata } from "next";
import { notFound } from "next/navigation";
import {
  getCurrentUserProfile,
  getProfileBundleByUsername,
  getSuggestedSkills,
} from "@/features/profiles/queries";
import {
  getFollowersAndFollowing,
  getRelationshipState,
} from "@/features/network/queries";
import { findDirectConversationIdWithUser } from "@/features/messaging/queries";
import { getDirectMessageEligibility } from "@/features/messaging/ui-state";
import { PaginatedFollowList } from "@/features/network/components/paginated-follow-list";
import { ProfileHeader } from "@/features/profiles/components/profile-header";
import { CredentialsManager } from "@/features/profiles/components/credentials-manager";
import { getProfilePosts } from "@/features/feed/queries";
import { FeedStream } from "@/features/feed/components/feed-stream";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ username: string }>;
}): Promise<Metadata> {
  const { username } = await params;
  const bundle = await getProfileBundleByUsername(username);
  if (!bundle) {
    return { title: "Founder profile" };
  }

  const displayName = bundle.profile.full_name || `@${bundle.profile.username}`;
  return {
    title: `${displayName} (@${bundle.profile.username})`,
    description:
      bundle.profile.headline ??
      `${displayName} on The Founders — The Home of Founders.`,
    robots:
      bundle.profile.search_indexable &&
      bundle.profile.account_visibility === "public"
        ? { index: true, follow: true }
        : { index: false, follow: false },
  };
}

export default async function FounderProfilePage({
  params,
}: {
  params: Promise<{ username: string }>;
}) {
  const { username } = await params;
  const [bundle, suggestedSkills] = await Promise.all([
    getProfileBundleByUsername(username),
    getSuggestedSkills(),
  ]);

  if (!bundle) {
    notFound();
  }

  const [
    relRes,
    followLists,
    profilePosts,
    existingConversationId,
    viewerContext,
  ] = await Promise.all([
    getRelationshipState(bundle.viewerId, bundle.profile.id),
    getFollowersAndFollowing(bundle.profile.id, bundle.viewerId, 24),
    getProfilePosts(bundle.profile.id, bundle.viewerId, { limit: 15 }),
    !bundle.isOwnProfile && bundle.viewerId
      ? findDirectConversationIdWithUser(bundle.viewerId, bundle.profile.id)
      : Promise.resolve(null),
    !bundle.isOwnProfile && bundle.viewerId
      ? getCurrentUserProfile()
      : Promise.resolve(null),
  ]);

  const dmEligibility = getDirectMessageEligibility({
    viewerId: bundle.viewerId,
    viewerSuspendedUntil: viewerContext?.profile.suspended_until ?? null,
    targetProfile: bundle.profile,
    relationship: relRes.state,
    existingConversationId,
  });

  return (
    <div className="space-y-6">
      <ProfileHeader
        profile={bundle.profile}
        avatarUrl={bundle.avatarUrl}
        coverUrl={bundle.coverUrl}
        isOwnProfile={bundle.isOwnProfile}
        viewerId={bundle.viewerId}
        relationship={relRes.state}
        networkSchemaReady={relRes.schemaReady}
        dmEligibility={dmEligibility}
      />

      <Tabs defaultValue="credentials">
        <TabsList aria-label="Founder profile sections">
          <TabsTrigger value="credentials">About &amp; Credentials</TabsTrigger>
          <TabsTrigger value="posts">Posts</TabsTrigger>
          <TabsTrigger value="followers">
            Followers ({bundle.profile.followers_count})
          </TabsTrigger>
          <TabsTrigger value="following">
            Following ({bundle.profile.following_count})
          </TabsTrigger>
        </TabsList>

        <TabsContent value="credentials">
          <CredentialsManager
            experiences={bundle.experiences}
            education={bundle.education}
            skills={bundle.skills}
            suggestedSkills={suggestedSkills}
            endorsedSkillIds={bundle.endorsedSkillIds}
            isOwnProfile={bundle.isOwnProfile}
            canEndorse={Boolean(bundle.viewerId)}
          />
        </TabsContent>

        <TabsContent value="posts">
          <FeedStream
            mode="profile"
            viewerId={bundle.viewerId}
            authorId={bundle.profile.id}
            authorUsername={bundle.profile.username}
            isOwnProfile={bundle.isOwnProfile}
            composerAuthor={
              bundle.isOwnProfile
                ? {
                    fullName:
                      bundle.profile.full_name || `@${bundle.profile.username}`,
                    avatarUrl: bundle.avatarUrl,
                  }
                : null
            }
            initialFeed={profilePosts}
          />
        </TabsContent>

        <TabsContent value="followers" className="space-y-3">
          <PaginatedFollowList
            targetProfileId={bundle.profile.id}
            list="followers"
            viewerId={bundle.viewerId}
            initialItems={followLists.followers}
            initialHasMore={followLists.followersHasMore}
            initialNextCursor={followLists.followersNextCursor}
            emptyTitle="No followers yet"
            emptyDescription={`When founders follow @${bundle.profile.username}, they will appear here.`}
            compact
          />
        </TabsContent>

        <TabsContent value="following" className="space-y-3">
          <PaginatedFollowList
            targetProfileId={bundle.profile.id}
            list="following"
            viewerId={bundle.viewerId}
            initialItems={followLists.following}
            initialHasMore={followLists.followingHasMore}
            initialNextCursor={followLists.followingNextCursor}
            emptyTitle="Not following anyone yet"
            emptyDescription={`Founders followed by @${bundle.profile.username} will appear here.`}
            compact
          />
        </TabsContent>
      </Tabs>
    </div>
  );
}
