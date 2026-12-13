"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import type { PostCardItem, PostCommentItem } from "../types";
import { PostCard } from "./post-card";

interface PostDetailViewProps {
  post: PostCardItem;
  viewerId: string | null;
  initialComments: PostCommentItem[];
  initialCommentsHasMore: boolean;
  initialCommentsNextCursor: string | null;
}

export function PostDetailView({
  post,
  viewerId,
  initialComments,
  initialCommentsHasMore,
  initialCommentsNextCursor,
}: PostDetailViewProps) {
  const router = useRouter();

  return (
    <PostCard
      post={post}
      viewerId={viewerId}
      defaultShowComments
      initialComments={initialComments}
      initialCommentsHasMore={initialCommentsHasMore}
      initialCommentsNextCursor={initialCommentsNextCursor}
      onDeleted={() => {
        router.push("/feed");
        router.refresh();
      }}
    />
  );
}
