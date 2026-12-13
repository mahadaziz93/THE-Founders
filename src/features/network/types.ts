import type {
  ConnectionStatusEnum,
  UserRoleEnum,
} from "@/types/database.types";

export interface FounderSummary {
  id: string;
  username: string;
  fullName: string;
  headline: string | null;
  avatarUrl: string | null;
  primaryRole: UserRoleEnum;
  location: string | null;
  isVerified: boolean;
  industries: string[];
  followersCount: number;
  connectionsCount: number;
}

export interface ConnectionRelation {
  id: string;
  status: ConnectionStatusEnum;
  direction: "outgoing" | "incoming";
}

export interface RelationshipState {
  isFollowing: boolean;
  isFollowedBy: boolean;
  connection: ConnectionRelation | null;
}

export interface FounderCardItem extends FounderSummary {
  relationship: RelationshipState;
  introNote?: string | null;
  timestamp?: string;
}

export type FollowListKind = "followers" | "following";

export interface FollowListPage {
  schemaReady: boolean;
  items: FounderCardItem[];
  hasMore: boolean;
  nextCursor: string | null;
}

export interface SuggestedFoundersPage {
  schemaReady: boolean;
  items: FounderCardItem[];
  hasMore: boolean;
  nextOffset: number | null;
}

export interface NetworkSnapshot {
  schemaReady: boolean;
  counts: {
    connections: number;
    followers: number;
    following: number;
  };
  connections: FounderCardItem[];
  incomingRequests: FounderCardItem[];
  outgoingRequests: FounderCardItem[];
  followers: FounderCardItem[];
  followersHasMore: boolean;
  followersNextCursor: string | null;
  following: FounderCardItem[];
  followingHasMore: boolean;
  followingNextCursor: string | null;
  suggestions: FounderCardItem[];
  suggestionsHasMore: boolean;
  suggestionsNextOffset: number | null;
}
