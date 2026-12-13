import type {
  PostCategoryEnum,
  PostVisibilityEnum,
  ReportReasonEnum,
  UserRoleEnum,
} from "@/types/database.types";

export type FeedMode = "for_you" | "following";

export interface PostAuthorSummary {
  id: string;
  username: string;
  fullName: string;
  headline: string | null;
  avatarUrl: string | null;
  primaryRole: UserRoleEnum;
  isVerified: boolean;
  searchIndexable: boolean;
}

export interface PostMediaItem {
  id: string;
  storagePath: string;
  signedUrl: string | null;
  mimeType: string;
  byteSize: number;
  width: number | null;
  height: number | null;
  altText: string | null;
  sortOrder: number;
}

export interface PostCardItem {
  id: string;
  author: PostAuthorSummary;
  body: string;
  category: PostCategoryEnum;
  visibility: PostVisibilityEnum;
  hasMedia: boolean;
  media: PostMediaItem[];
  likesCount: number;
  commentsCount: number;
  savesCount: number;
  likedByViewer: boolean;
  savedByViewer: boolean;
  isHidden: boolean;
  isAuthor: boolean;
  editedAt: string | null;
  createdAt: string;
}

export interface FeedPageResult {
  schemaReady: boolean;
  items: PostCardItem[];
  hasMore: boolean;
  nextCursor: string | null;
}

export interface PostCommentItem {
  id: string;
  postId: string;
  parentCommentId: string | null;
  author: PostAuthorSummary;
  body: string;
  isAuthor: boolean;
  editedAt: string | null;
  createdAt: string;
  replies: PostCommentItem[];
}

export interface CommentsPageResult {
  schemaReady: boolean;
  items: PostCommentItem[];
  hasMore: boolean;
  nextCursor: string | null;
}

export const POST_CATEGORY_LABELS: Record<PostCategoryEnum, string> = {
  build_in_public: "Build in Public",
  product_launch: "Product Launch",
  fundraising: "Fundraising",
  hiring: "Hiring & Team",
  lessons_learned: "Lessons Learned",
  industry_insight: "Industry Insight",
  question: "Founder Question",
  general: "Update",
};

export const POST_VISIBILITY_LABELS: Record<PostVisibilityEnum, string> = {
  public: "Public",
  followers: "Followers & Connections",
  connections: "Connections Only",
  private: "Only Me (Private)",
};

export const REPORT_REASON_LABELS: Record<ReportReasonEnum, string> = {
  spam: "Spam or self-promotion abuse",
  harassment: "Harassment or abusive behavior",
  misinformation: "False claims or misleading metrics",
  inappropriate_content: "Inappropriate or unsafe content",
  impersonation: "Impersonation or fake identity",
  intellectual_property: "Copyright or IP infringement",
  other: "Other policy concern",
};
