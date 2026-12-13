import type {
  PitchAccessStatusEnum,
  PitchDeckAccessEnum,
  PitchInterestStatusEnum,
  PitchInterestTypeEnum,
  PitchStatusEnum,
  PitchVisibilityEnum,
  StartupStageEnum,
  UserRoleEnum,
} from "@/types/database.types";
import type { AllowedPitchDocumentMime } from "@/lib/supabase/storage";

export interface PitchProfileSummary {
  id: string;
  username: string;
  fullName: string;
  headline: string | null;
  avatarUrl: string | null;
  primaryRole: UserRoleEnum;
  isVerified: boolean;
}

export interface PitchCardItem {
  id: string;
  founderId: string;
  founder: PitchProfileSummary;
  startupName: string;
  tagline: string;
  description: string;
  industry: string;
  stage: StartupStageEnum;
  location: string | null;
  websiteUrl: string | null;
  fundingSeeking: boolean;
  fundingAmountMinUsd: number | null;
  fundingAmountMaxUsd: number | null;
  fundingCurrency: string;
  fundingRoundLabel: string | null;
  visibility: PitchVisibilityEnum;
  deckAccessMode: PitchDeckAccessEnum;
  status: PitchStatusEnum;
  interestsCount: number;
  documentsCount: number;
  isOwner: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface PitchDocumentItem {
  id: string;
  pitchId: string;
  uploaderId: string;
  title: string;
  fileName: string;
  /** Populated ONLY for the pitch owner; strictly `null` for non-owner viewers. */
  storagePath: string | null;
  mimeType: AllowedPitchDocumentMime;
  byteSize: number;
  sortOrder: number;
  createdAt: string;
}

export interface PitchAccessGrantSummary {
  id: string;
  pitchId: string;
  granteeId: string;
  status: PitchAccessStatusEnum;
  requestNote: string | null;
  grantedBy: string | null;
  respondedAt: string | null;
  expiresAt: string | null;
  isActiveApproval: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface PitchAccessGrantItem extends PitchAccessGrantSummary {
  grantee: PitchProfileSummary;
}

export interface MyPitchAccessRequestItem extends PitchAccessGrantSummary {
  pitch: {
    id: string;
    startupName: string;
    tagline: string;
    industry: string;
    stage: StartupStageEnum;
    status: PitchStatusEnum;
    visibility: PitchVisibilityEnum;
    deckAccessMode: PitchDeckAccessEnum;
    founderId: string;
  } | null;
}

export interface PitchInterestSummary {
  id: string;
  pitchId: string;
  interestedUserId: string;
  interestType: PitchInterestTypeEnum;
  message: string;
  status: PitchInterestStatusEnum;
  conversationId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface PitchInterestItem extends PitchInterestSummary {
  interestedUser: PitchProfileSummary;
}

export interface MyPitchInterestItem extends PitchInterestSummary {
  pitch: {
    id: string;
    startupName: string;
    tagline: string;
    industry: string;
    stage: StartupStageEnum;
    status: PitchStatusEnum;
    founderId: string;
  } | null;
}

export interface PitchDetail extends PitchCardItem {
  useOfFunds: string | null;
  tractionSummary: string | null;
  documents: PitchDocumentItem[];
  canDownloadDocuments: boolean;
  viewerAccessGrant: PitchAccessGrantSummary | null;
  viewerInterest: PitchInterestSummary | null;
}

export interface PitchesPageResult {
  schemaReady: boolean;
  items: PitchCardItem[];
  hasMore: boolean;
  nextCursor: string | null;
}

export interface PitchDiscoveryFilters {
  search?: string | null;
  stage?: StartupStageEnum | null;
  industry?: string | null;
  fundingSeeking?: boolean | null;
  cursor?: string | null;
  limit?: number;
}

export interface PreparedPitchDocumentUpload {
  pitchId: string;
  storagePath: string;
  token: string;
  signedUrl: string;
  maxBytes: number;
  expectedMime: AllowedPitchDocumentMime;
}

export interface VerifiedPitchDocumentResult {
  pitchId: string;
  storagePath: string;
  mimeType: AllowedPitchDocumentMime;
  byteSize: number;
}

export interface SignedPitchDocumentDownload {
  documentId: string;
  pitchId: string;
  fileName: string;
  mimeType: AllowedPitchDocumentMime;
  signedUrl: string;
  expiresInSeconds: number;
}
