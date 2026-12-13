import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AlertTriangle, ArrowLeft } from "lucide-react";
import { getCurrentUserProfile } from "@/features/profiles/queries";
import { getPostById, getPostComments } from "@/features/feed/queries";
import { uuidSchema } from "@/features/feed/schemas";
import { PostDetailView } from "@/features/feed/components/post-detail-view";
import { Button } from "@/components/ui/button";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ postId: string }>;
}): Promise<Metadata> {
  const { postId } = await params;
  if (!uuidSchema.safeParse(postId).success) {
    return { title: "Post" };
  }

  const current = await getCurrentUserProfile();
  const res = await getPostById(postId, current?.userId ?? null);
  if (!res.post) {
    return { title: "Post" };
  }

  const excerpt = res.post.body.slice(0, 80).trim();
  return {
    title: excerpt
      ? `${res.post.author.fullName}: "${excerpt}${res.post.body.length > 80 ? "..." : ""}"`
      : `Post by ${res.post.author.fullName}`,
    description:
      excerpt || `Shared by @${res.post.author.username} on The Founders.`,
    robots:
      res.post.visibility === "public" && res.post.author.searchIndexable
        ? { index: true, follow: true }
        : { index: false, follow: false },
  };
}

export default async function PostDetailPage({
  params,
}: {
  params: Promise<{ postId: string }>;
}) {
  const { postId } = await params;
  if (!uuidSchema.safeParse(postId).success) {
    notFound();
  }

  const current = await getCurrentUserProfile();
  const viewerId = current?.userId ?? null;

  const [postResult, commentsResult] = await Promise.all([
    getPostById(postId, viewerId),
    getPostComments(postId, viewerId, { limit: 20 }),
  ]);

  if (!postResult.schemaReady) {
    return (
      <div className="space-y-4">
        <Button asChild tone="ghost" size="sm">
          <Link href="/feed">
            <ArrowLeft className="h-4 w-4" />
            Back to feed
          </Link>
        </Button>
        <div
          role="status"
          className="flex items-start gap-3 rounded-xl border border-warning/30 bg-warning/10 p-4 text-xs text-ink"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" />
          <div className="space-y-1">
            <p className="font-semibold">
              Phase 3 database migrations pending deployment
            </p>
            <p className="text-ink-muted">
              Apply migrations <code className="font-mono">0008</code>–
              <code className="font-mono">0010</code> in Supabase to load post
              details and comments.
            </p>
          </div>
        </div>
      </div>
    );
  }

  if (!postResult.post) {
    notFound();
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <Button asChild tone="ghost" size="sm">
          <Link href="/feed">
            <ArrowLeft className="h-4 w-4" />
            Back to feed
          </Link>
        </Button>
        <Link
          href={`/u/${postResult.post.author.username}`}
          className="text-xs font-medium text-accent hover:underline"
        >
          View @{postResult.post.author.username}&apos;s profile
        </Link>
      </div>

      <PostDetailView
        post={postResult.post}
        viewerId={viewerId}
        initialComments={commentsResult.items}
        initialCommentsHasMore={commentsResult.hasMore}
        initialCommentsNextCursor={commentsResult.nextCursor}
      />
    </div>
  );
}
