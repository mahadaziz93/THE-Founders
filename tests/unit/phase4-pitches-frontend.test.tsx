import fs from "node:fs";
import path from "node:path";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type {
  MyPitchAccessRequestItem,
  MyPitchInterestItem,
  PitchAccessGrantItem,
  PitchCardItem,
  PitchDetail,
  PitchDocumentItem,
  PitchesPageResult,
  PitchInterestItem,
} from "@/features/pitches/types";

const {
  mockPush,
  mockRefresh,
  mockPathname,
  mockGetCurrentUserProfile,
  mockGetDiscoverablePitches,
  mockGetMyPitches,
  mockGetSharedWithMePitches,
  mockGetPitchDetail,
  mockGetPitchAccessGrantsForFounder,
  mockGetMyPitchAccessRequests,
  mockGetPitchInterestsForFounder,
  mockGetMyPitchInterests,
} = vi.hoisted(() => ({
  mockPush: vi.fn(),
  mockRefresh: vi.fn(),
  mockPathname: vi.fn(() => "/pitches"),
  mockGetCurrentUserProfile: vi.fn(),
  mockGetDiscoverablePitches: vi.fn(),
  mockGetMyPitches: vi.fn(),
  mockGetSharedWithMePitches: vi.fn(),
  mockGetPitchDetail: vi.fn(),
  mockGetPitchAccessGrantsForFounder: vi.fn(),
  mockGetMyPitchAccessRequests: vi.fn(),
  mockGetPitchInterestsForFounder: vi.fn(),
  mockGetMyPitchInterests: vi.fn(),
}));

vi.mock("server-only", () => ({}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: mockPush, refresh: mockRefresh }),
  usePathname: () => mockPathname(),
}));

vi.mock("next/link", () => ({
  default: ({
    href,
    children,
    ...rest
  }: {
    href: string;
    children: React.ReactNode;
    [key: string]: unknown;
  }) => React.createElement("a", { href, ...rest }, children),
}));

vi.mock("@/lib/env", () => ({
  isSupabaseConfigured: () => true,
  getPublicEnv: () => ({
    supabaseUrl: "https://example.supabase.co",
    supabasePublishableKey: "test-publishable-key",
    siteUrl: "http://localhost:3000",
  }),
}));

vi.mock("@/features/profiles/queries", () => ({
  getCurrentUserProfile: mockGetCurrentUserProfile,
}));

vi.mock("@/features/pitches/queries", () => ({
  getDiscoverablePitches: mockGetDiscoverablePitches,
  getMyPitches: mockGetMyPitches,
  getSharedWithMePitches: mockGetSharedWithMePitches,
  getPitchDetail: mockGetPitchDetail,
  getPitchAccessGrantsForFounder: mockGetPitchAccessGrantsForFounder,
  getMyPitchAccessRequests: mockGetMyPitchAccessRequests,
  getPitchInterestsForFounder: mockGetPitchInterestsForFounder,
  getMyPitchInterests: mockGetMyPitchInterests,
}));

vi.mock("@/features/messaging/components/inbox-realtime-provider", () => ({
  InboxRealtimeProvider: ({ children }: { children: React.ReactNode }) =>
    React.createElement(React.Fragment, null, children),
  useInboxRealtime: () => ({
    unreadMessages: 2,
    unreadNotifications: 3,
    isConnected: true,
  }),
}));

import { AppShell } from "@/components/layout/app-shell";
import { PRIMARY_NAV_ITEMS } from "@/components/layout/nav-items";
import {
  composePitchDescription,
  formatFileSize,
  formatFundingRange,
  formatUtcDate,
  isProfileSuspended,
  parsePitchDescription,
} from "@/features/pitches/format";
import { PitchDiscoveryView } from "@/features/pitches/components/pitch-discovery-view";
import { PitchDetailView } from "@/features/pitches/components/pitch-detail-view";
import { PitchDocumentsManager } from "@/features/pitches/components/pitch-documents-manager";
import { PitchForm } from "@/features/pitches/components/pitch-form";
import { FounderPitchesDashboard } from "@/features/pitches/components/founder-pitches-dashboard";
import PitchVaultPage from "@/app/(platform)/pitches/page";
import NewPitchPage from "@/app/(platform)/pitches/new/page";
import MyPitchesPage from "@/app/(platform)/pitches/mine/page";
import PitchDetailPage from "@/app/(platform)/pitches/[pitchId]/page";
import EditPitchPage from "@/app/(platform)/pitches/[pitchId]/edit/page";

const FOUNDER_ID = "11111111-1111-4111-8111-111111111111";
const INVESTOR_ID = "22222222-2222-4222-8222-222222222222";
const PITCH_ID = "44444444-4444-4444-8444-444444444444";
const DOC_ID = "66666666-6666-4666-8666-666666666666";
const GRANT_ID = "77777777-7777-4777-8777-777777777777";
const INTEREST_ID = "88888888-8888-4888-8888-888888888888";

function makePitchCard(overrides: Partial<PitchCardItem> = {}): PitchCardItem {
  return {
    id: PITCH_ID,
    founderId: FOUNDER_ID,
    founder: {
      id: FOUNDER_ID,
      username: "elena",
      fullName: "Elena Vance",
      headline: "CEO at NovaGrid",
      avatarUrl: null,
      primaryRole: "founder",
      isVerified: true,
    },
    startupName: "NovaGrid Energy",
    tagline: "Autonomous microgrid orchestration for industrial campuses",
    description: composePitchDescription({
      problem: "Industrial facilities overpay for peak electricity demand.",
      solution: "Predictive AI battery dispatch reduces peak tariff spikes.",
      businessDetails: "Hardware-light SaaS subscription with 32% savings share.",
    }),
    industry: "Climate Tech",
    stage: "seed",
    location: "San Francisco, CA",
    websiteUrl: "https://novagrid.example.com",
    fundingSeeking: true,
    fundingAmountMinUsd: 1_500_000,
    fundingAmountMaxUsd: 3_000_000,
    fundingCurrency: "USD",
    fundingRoundLabel: "Seed Round",
    visibility: "public",
    deckAccessMode: "request_only",
    status: "active",
    interestsCount: 4,
    documentsCount: 1,
    isOwner: false,
    createdAt: "2026-12-13T10:00:00.000Z",
    updatedAt: "2026-12-13T10:00:00.000Z",
    ...overrides,
  };
}

function makeDoc(overrides: Partial<PitchDocumentItem> = {}): PitchDocumentItem {
  return {
    id: DOC_ID,
    pitchId: PITCH_ID,
    uploaderId: FOUNDER_ID,
    title: "Seed Investor Deck",
    fileName: "NovaGrid-Seed-Deck.pdf",
    storagePath: null,
    mimeType: "application/pdf",
    byteSize: 2_400_000,
    sortOrder: 0,
    createdAt: "2026-12-13T10:00:00.000Z",
    ...overrides,
  };
}

function makePitchDetail(overrides: Partial<PitchDetail> = {}): PitchDetail {
  return {
    ...makePitchCard(),
    useOfFunds: "Grid telemetry engineering and 6 industrial pilot rollouts.",
    tractionSummary: "$420k ARR across 4 active manufacturing campuses.",
    documents: [makeDoc()],
    canDownloadDocuments: false,
    viewerAccessGrant: null,
    viewerInterest: null,
    ...overrides,
  };
}

describe("Phase 4 Stage 5 Pitch Vault Frontend & Authorization Boundaries", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("integrates Pitch Vault into protected middleware and AppShell desktop + mobile navigation", () => {
    const middlewareSource = fs.readFileSync(
      path.join(process.cwd(), "src/lib/supabase/middleware.ts"),
      "utf8"
    );
    expect(middlewareSource).toContain('"/pitches"');
    expect(PRIMARY_NAV_ITEMS.some((item) => item.href === "/pitches")).toBe(
      true
    );

    const shellHtml = renderToStaticMarkup(
      <AppShell
        user={{
          id: FOUNDER_ID,
          username: "elena",
          fullName: "Elena Vance",
          headline: "Founder",
          avatarUrl: null,
          primaryRole: "founder",
          isVerified: true,
        }}
        unreadMessages={2}
        unreadNotifications={3}
      >
        <div>Vault content</div>
      </AppShell>
    );

    expect(shellHtml).toContain('href="/pitches"');
    expect(shellHtml).toContain("Pitch Vault");
    expect(shellHtml).toContain('aria-label="Pitch Vault"');
    expect(shellHtml).toContain('href="/messages"');
    expect(shellHtml).toContain('href="/notifications"');
  });

  it("enforces authentication across all Pitch Vault Server Component routes", async () => {
    mockGetCurrentUserProfile.mockResolvedValue(null);

    const pages = await Promise.all([
      PitchVaultPage(),
      NewPitchPage(),
      MyPitchesPage(),
      PitchDetailPage({ params: Promise.resolve({ pitchId: PITCH_ID }) }),
      EditPitchPage({ params: Promise.resolve({ pitchId: PITCH_ID }) }),
    ]);

    for (const element of pages) {
      const html = renderToStaticMarkup(element);
      expect(html).toContain("Sign in");
      expect(html).toContain("/login");
    }

    expect(mockGetDiscoverablePitches).not.toHaveBeenCalled();
    expect(mockGetMyPitches).not.toHaveBeenCalled();
    expect(mockGetPitchDetail).not.toHaveBeenCalled();
  });

  it("renders generic unavailable state on invalid UUID, hidden private pitch, and non-owner /edit access without leaking existence", async () => {
    mockGetCurrentUserProfile.mockResolvedValue({
      userId: INVESTOR_ID,
      profile: { username: "maya", full_name: "Maya Lin" },
    });

    // 1. Malformed UUID fails before DB lookup
    const badDetailHtml = renderToStaticMarkup(
      await PitchDetailPage({
        params: Promise.resolve({ pitchId: "not-a-valid-uuid" }),
      })
    );
    expect(badDetailHtml).toContain("Pitch unavailable");
    expect(mockGetPitchDetail).not.toHaveBeenCalled();

    const badEditHtml = renderToStaticMarkup(
      await EditPitchPage({
        params: Promise.resolve({ pitchId: "not-a-valid-uuid" }),
      })
    );
    expect(badEditHtml).toContain("Pitch unavailable");
    expect(mockGetPitchDetail).not.toHaveBeenCalled();

    // 2. Hidden / private pitch returns generic unavailable state
    mockGetPitchDetail.mockResolvedValue({ schemaReady: true, pitch: null });
    const hiddenDetailHtml = renderToStaticMarkup(
      await PitchDetailPage({ params: Promise.resolve({ pitchId: PITCH_ID }) })
    );
    expect(hiddenDetailHtml).toContain("Pitch unavailable");
    expect(mockGetPitchAccessGrantsForFounder).not.toHaveBeenCalled();

    // 3. Non-owner trying to open `/pitches/[pitchId]/edit` for a public pitch gets generic unavailable state
    mockGetPitchDetail.mockResolvedValue({
      schemaReady: true,
      pitch: makePitchDetail({ isOwner: false }),
    });
    const nonOwnerEditHtml = renderToStaticMarkup(
      await EditPitchPage({ params: Promise.resolve({ pitchId: PITCH_ID }) })
    );
    expect(nonOwnerEditHtml).toContain("Pitch unavailable");
    expect(nonOwnerEditHtml).not.toContain("Save Changes");
    expect(nonOwnerEditHtml).not.toContain("NovaGrid Energy");

    // 4. Non-owner viewing `/pitches/[pitchId]` never queries founder-only grants/interests
    const nonOwnerDetailHtml = renderToStaticMarkup(
      await PitchDetailPage({ params: Promise.resolve({ pitchId: PITCH_ID }) })
    );
    expect(nonOwnerDetailHtml).toContain("NovaGrid Energy");
    expect(nonOwnerDetailHtml).toContain("Request Deck Access");
    expect(nonOwnerDetailHtml).toContain("Express Interest");
    expect(nonOwnerDetailHtml).toContain("Message Founder");
    expect(nonOwnerDetailHtml).not.toContain("Founder Lifecycle Controls");
    expect(mockGetPitchAccessGrantsForFounder).not.toHaveBeenCalled();
    expect(mockGetPitchInterestsForFounder).not.toHaveBeenCalled();
  });

  it("loads founder grants and received inquiries ONLY for the pitch owner on /pitches/[pitchId]", async () => {
    mockGetCurrentUserProfile.mockResolvedValue({
      userId: FOUNDER_ID,
      profile: { username: "elena", full_name: "Elena Vance" },
    });
    mockGetPitchDetail.mockResolvedValue({
      schemaReady: true,
      pitch: makePitchDetail({
        isOwner: true,
        canDownloadDocuments: true,
        status: "draft",
        documents: [
          makeDoc({
            storagePath: `${FOUNDER_ID}/${PITCH_ID}/deck-aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa.pdf`,
          }),
        ],
      }),
    });

    const sampleGrant: PitchAccessGrantItem = {
      id: GRANT_ID,
      pitchId: PITCH_ID,
      granteeId: INVESTOR_ID,
      status: "pending",
      requestNote: "Partner at Horizon Ventures",
      grantedBy: null,
      respondedAt: null,
      expiresAt: null,
      isActiveApproval: false,
      createdAt: "2026-12-13T10:00:00.000Z",
      updatedAt: "2026-12-13T10:00:00.000Z",
      grantee: {
        id: INVESTOR_ID,
        username: "maya",
        fullName: "Maya Lin",
        headline: "Seed Investor",
        avatarUrl: null,
        primaryRole: "investor",
        isVerified: true,
      },
    };
    const sampleInterest: PitchInterestItem = {
      id: INTEREST_ID,
      pitchId: PITCH_ID,
      interestedUserId: INVESTOR_ID,
      interestType: "investor",
      message: "Would love to discuss leading your Seed round.",
      status: "new",
      conversationId: null,
      createdAt: "2026-12-13T10:00:00.000Z",
      updatedAt: "2026-12-13T10:00:00.000Z",
      interestedUser: sampleGrant.grantee,
    };

    mockGetPitchAccessGrantsForFounder.mockResolvedValue({
      schemaReady: true,
      authorized: true,
      items: [sampleGrant],
    });
    mockGetPitchInterestsForFounder.mockResolvedValue({
      schemaReady: true,
      authorized: true,
      items: [sampleInterest],
    });

    const ownerHtml = renderToStaticMarkup(
      await PitchDetailPage({ params: Promise.resolve({ pitchId: PITCH_ID }) })
    );

    expect(mockGetPitchAccessGrantsForFounder).toHaveBeenCalledWith(
      FOUNDER_ID,
      PITCH_ID
    );
    expect(mockGetPitchInterestsForFounder).toHaveBeenCalledWith(
      FOUNDER_ID,
      PITCH_ID
    );
    expect(ownerHtml).toContain("Founder Lifecycle Controls");
    expect(ownerHtml).toContain("Publish Pitch");
    expect(ownerHtml).toContain("Mark Archived");
    // Draft pitches cannot transition directly to Paused or Funded
    expect(ownerHtml).not.toContain("Mark Paused");
    expect(ownerHtml).not.toContain("Mark Funded");
    expect(ownerHtml).toContain("Partner at Horizon Ventures");
    expect(ownerHtml).toContain("Would love to discuss leading your Seed round.");
    expect(ownerHtml).not.toContain("Request Deck Access");
  });

  it("never exposes private storage paths or download buttons to unauthorized viewers in PitchDocumentsManager", () => {
    const secretPath = `${FOUNDER_ID}/${PITCH_ID}/deck-aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa.pdf`;

    // 1. Unauthorized viewer (locked)
    const lockedHtml = renderToStaticMarkup(
      <PitchDocumentsManager
        pitchId={PITCH_ID}
        initialDocuments={[makeDoc({ storagePath: null })]}
        isOwner={false}
        canDownloadDocuments={false}
      />
    );
    expect(lockedHtml).toContain("Access gated");
    expect(lockedHtml).toContain("Locked");
    expect(lockedHtml).not.toContain(">Download<");
    expect(lockedHtml).not.toContain(secretPath);
    expect(lockedHtml).not.toContain("/storage/v1/object/public/pitch-decks");
    expect(lockedHtml).not.toContain("Select PDF or image");

    // 2. Authorized non-owner viewer (unlocked download, no owner upload/delete controls)
    const unlockedHtml = renderToStaticMarkup(
      <PitchDocumentsManager
        pitchId={PITCH_ID}
        initialDocuments={[makeDoc({ storagePath: null })]}
        isOwner={false}
        canDownloadDocuments
      />
    );
    expect(unlockedHtml).toContain("Downloads unlocked");
    expect(unlockedHtml).toContain("Download");
    expect(unlockedHtml).not.toContain("Select PDF or image");
    expect(unlockedHtml).not.toContain(secretPath);

    // 3. Owner at 5-document cap sees disabled upload state
    const fiveDocs = [0, 1, 2, 3, 4].map((sortOrder) =>
      makeDoc({ id: `${DOC_ID.slice(0, -1)}${sortOrder}`, sortOrder })
    );
    const ownerCapHtml = renderToStaticMarkup(
      <PitchDocumentsManager
        pitchId={PITCH_ID}
        initialDocuments={fiveDocs}
        isOwner
        canDownloadDocuments
      />
    );
    expect(ownerCapHtml).toContain("Maximum 5 documents reached");
  });

  it("renders PitchDiscoveryView, FounderPitchesDashboard, and PitchForm cleanly with safe links", () => {
    const emptyPage: PitchesPageResult = {
      schemaReady: true,
      items: [],
      hasMore: false,
      nextCursor: null,
    };
    const discoverPage: PitchesPageResult = {
      schemaReady: true,
      items: [makePitchCard()],
      hasMore: true,
      nextCursor: "cursor-token",
    };
    const hiddenPitchRequest: MyPitchAccessRequestItem = {
      id: GRANT_ID,
      pitchId: PITCH_ID,
      granteeId: INVESTOR_ID,
      status: "pending",
      requestNote: "Requesting deck access",
      grantedBy: null,
      respondedAt: null,
      expiresAt: null,
      isActiveApproval: false,
      createdAt: "2026-12-13T10:00:00.000Z",
      updatedAt: "2026-12-13T10:00:00.000Z",
      pitch: null,
    };
    const myInterest: MyPitchInterestItem = {
      id: INTEREST_ID,
      pitchId: PITCH_ID,
      interestedUserId: INVESTOR_ID,
      interestType: "investor",
      message: "Excited about your traction in industrial microgrids.",
      status: "new",
      conversationId: null,
      createdAt: "2026-12-13T10:00:00.000Z",
      updatedAt: "2026-12-13T10:00:00.000Z",
      pitch: null,
    };

    const discoverHtml = renderToStaticMarkup(
      <PitchDiscoveryView
        initialDiscover={discoverPage}
        initialShared={emptyPage}
        initialMyRequests={[hiddenPitchRequest]}
        initialMyInterests={[myInterest]}
      />
    );
    expect(discoverHtml).toContain("NovaGrid Energy");
    expect(discoverHtml).toContain("Load more pitches");
    expect(discoverHtml).toContain("Create Pitch");
    expect(discoverHtml).toContain("Founder Dashboard");

    const dashboardHtml = renderToStaticMarkup(
      <FounderPitchesDashboard
        initialPage={{
          schemaReady: true,
          items: [makePitchCard({ isOwner: true, status: "active" })],
          hasMore: false,
          nextCursor: null,
        }}
      />
    );
    expect(dashboardHtml).toContain("Founder Pitch Dashboard");
    expect(dashboardHtml).toContain("Manage &amp; Requests");
    expect(dashboardHtml).toContain("Paused");
    expect(dashboardHtml).toContain("Funded");
    expect(dashboardHtml).toContain("Archived");

    const createFormHtml = renderToStaticMarkup(<PitchForm mode="create" />);
    expect(createFormHtml).toContain("Save Draft");
    expect(createFormHtml).toContain("Publish Pitch");
    expect(createFormHtml).toContain("Problem");
    expect(createFormHtml).toContain("Solution");
    expect(createFormHtml).toContain("Funding Requirements");

    // Defense-in-depth: unsafe javascript: website URL is never rendered as anchor
    const detailWithBadUrl = renderToStaticMarkup(
      <PitchDetailView
        pitch={makePitchDetail({
          websiteUrl: "javascript:alert(1)",
        })}
      />
    );
    expect(detailWithBadUrl).not.toContain("javascript:alert(1)");
  });

  it("formats funding ranges, file sizes, UTC dates, and structured descriptions deterministically and avoids duplicate notifications in UI", () => {
    expect(
      formatFundingRange({
        fundingSeeking: true,
        minUsd: 1_500_000,
        maxUsd: 3_000_000,
        currency: "USD",
        roundLabel: "Seed",
      })
    ).toBe("Seed · $1.5M – $3M");
    expect(
      formatFundingRange({
        fundingSeeking: false,
        minUsd: null,
        maxUsd: null,
        currency: "USD",
      })
    ).toBe("Not actively raising");
    expect(formatFileSize(1_572_864)).toBe("1.5 MB");
    expect(formatUtcDate("2026-12-13T10:00:00.000Z")).toBe("Dec 13, 2026");

    const composed = composePitchDescription({
      problem: "Peak tariff spikes",
      solution: "Predictive storage dispatch",
      businessDetails: "SaaS + shared savings",
    });
    expect(parsePitchDescription(composed)).toEqual({
      problem: "Peak tariff spikes",
      solution: "Predictive storage dispatch",
      businessDetails: "SaaS + shared savings",
    });

    // Verify zero Stage 5 components directly touch `notifications` table or construct public `pitch-decks` URLs
    const componentsDir = path.join(
      process.cwd(),
      "src/features/pitches/components"
    );
    for (const file of fs.readdirSync(componentsDir)) {
      const source = fs.readFileSync(path.join(componentsDir, file), "utf8");
      expect(source).not.toContain('.from("notifications")');
      expect(source).not.toContain("getPublicUrl");
      expect(source).not.toContain("getPublicStorageUrl");
    }
  });

  it("blocks suspended users on all 5 Pitch Vault Server Component routes without querying pitch tables (S5-M4)", async () => {
    const futureSuspension = new Date(Date.now() + 86_400_000).toISOString();
    expect(isProfileSuspended({ suspended_until: futureSuspension })).toBe(true);
    expect(
      isProfileSuspended({
        suspended_until: new Date(Date.now() - 86_400_000).toISOString(),
      })
    ).toBe(false);
    expect(isProfileSuspended({ suspended_until: null })).toBe(false);

    mockGetCurrentUserProfile.mockResolvedValue({
      userId: INVESTOR_ID,
      profile: {
        username: "maya",
        full_name: "Maya Lin",
        suspended_until: futureSuspension,
      },
    });

    const pages = await Promise.all([
      PitchVaultPage(),
      NewPitchPage(),
      MyPitchesPage(),
      PitchDetailPage({ params: Promise.resolve({ pitchId: PITCH_ID }) }),
      EditPitchPage({ params: Promise.resolve({ pitchId: PITCH_ID }) }),
    ]);

    for (const element of pages) {
      const html = renderToStaticMarkup(element);
      expect(html).toContain("Account suspended");
      expect(html).not.toContain("Save Draft");
      expect(html).not.toContain("Founder Pitch Dashboard");
    }

    expect(mockGetDiscoverablePitches).not.toHaveBeenCalled();
    expect(mockGetMyPitches).not.toHaveBeenCalled();
    expect(mockGetSharedWithMePitches).not.toHaveBeenCalled();
    expect(mockGetPitchDetail).not.toHaveBeenCalled();
  });

  it("round-trips partial structured pitch narratives and handles expired grants + draft approval restrictions (S5-M2, S5-L1, S5-L2)", () => {
    // Partial narrative: Problem + Business Model without Solution
    const withoutSolution = composePitchDescription({
      problem: "Manual grid balancing wastes 18% peak energy.",
      solution: "",
      businessDetails: "SaaS subscription billed per MWh managed.",
    });
    expect(parsePitchDescription(withoutSolution)).toEqual({
      problem: "Manual grid balancing wastes 18% peak energy.",
      solution: "",
      businessDetails: "SaaS subscription billed per MWh managed.",
    });

    // Partial narrative: Solution + Business Model without Problem
    const withoutProblem = composePitchDescription({
      problem: "",
      solution: "Autonomous battery controller.",
      businessDetails: "Enterprise annual license.",
    });
    expect(parsePitchDescription(withoutProblem)).toEqual({
      problem: "",
      solution: "Autonomous battery controller.",
      businessDetails: "Enterprise annual license.",
    });

    // Unstructured legacy description
    expect(parsePitchDescription("Plain pitch overview text.")).toEqual({
      problem: "",
      solution: "",
      businessDetails: "Plain pitch overview text.",
    });

    // Expired approved grant displays "Expired" (not "Approved") for viewer
    const expiredViewerHtml = renderToStaticMarkup(
      <PitchDetailView
        pitch={makePitchDetail({
          canDownloadDocuments: false,
          viewerAccessGrant: {
            id: GRANT_ID,
            pitchId: PITCH_ID,
            granteeId: INVESTOR_ID,
            status: "approved",
            requestNote: "Investor review",
            grantedBy: FOUNDER_ID,
            respondedAt: "2026-12-01T10:00:00.000Z",
            expiresAt: "2026-12-10T10:00:00.000Z",
            isActiveApproval: false,
            createdAt: "2026-12-01T10:00:00.000Z",
            updatedAt: "2026-12-01T10:00:00.000Z",
          },
        })}
      />
    );
    expect(expiredViewerHtml).toContain("Expired");
    expect(expiredViewerHtml).not.toContain(">Approved<");

    // Draft pitch disables Approve / Grant Access while keeping Decline & Revoke enabled (L-5R alignment)
    const draftOwnerHtml = renderToStaticMarkup(
      <PitchDetailView
        pitch={makePitchDetail({
          isOwner: true,
          status: "draft",
          canDownloadDocuments: true,
        })}
        initialFounderGrants={[
          {
            id: GRANT_ID,
            pitchId: PITCH_ID,
            granteeId: INVESTOR_ID,
            status: "pending",
            requestNote: "Please approve",
            grantedBy: null,
            respondedAt: null,
            expiresAt: null,
            isActiveApproval: false,
            createdAt: "2026-12-13T10:00:00.000Z",
            updatedAt: "2026-12-13T10:00:00.000Z",
            grantee: {
              id: INVESTOR_ID,
              username: "maya",
              fullName: "Maya Lin",
              headline: "Investor",
              avatarUrl: null,
              primaryRole: "investor",
              isVerified: true,
            },
          },
        ]}
      />
    );
    expect(draftOwnerHtml).toContain(
      "Publish or reactivate this pitch before approving or creating new access grants"
    );
    expect(draftOwnerHtml).toContain("Decline");

    // PitchForm Cancel link must not carry invalid HTML `type="button"` on an <a> tag
    const editFormHtml = renderToStaticMarkup(
      <PitchForm mode="edit" initialPitch={makePitchDetail({ isOwner: true })} />
    );
    expect(editFormHtml).toContain(`href="/pitches/${PITCH_ID}"`);
    expect(editFormHtml).not.toMatch(/<a[^>]*type="button"/);
  });

  it("verifies PitchDocumentsManager abort/orphan cleanup and server-rejection reset guards (S5-M3)", () => {
    const source = fs.readFileSync(
      path.join(
        process.cwd(),
        "src/features/pitches/components/pitch-documents-manager.tsx"
      ),
      "utf8"
    );
    // Abort + mount tracking guards prevent attaching discarded/unmounted uploads and clean up orphans
    expect(source).toContain("uploadRunIdRef");
    expect(source).toContain("isMountedRef");
    expect(source).toContain("isAborted()");
    expect(source).toContain("isServerDeletedRejection");
    expect(source).toContain("cleanupOrphanPitchDocumentsAction");
  });

  it("revalidates Pitch Vault routes on block/unblock, privacy, and connection changes and enforces redirect+timeout parity in attachment verifiers (Stage 6)", () => {
    const profileActionsSource = fs.readFileSync(
      path.join(process.cwd(), "src/features/profiles/actions.ts"),
      "utf8"
    );
    const blockFn = profileActionsSource.slice(
      profileActionsSource.indexOf("export async function blockUserAction")
    );
    expect(blockFn).toContain('revalidatePath("/pitches")');
    expect(blockFn).toContain('revalidatePath("/pitches/mine")');
    expect(blockFn).toContain('revalidatePath("/pitches/[pitchId]", "page")');

    const networkActionsSource = fs.readFileSync(
      path.join(process.cwd(), "src/features/network/actions.ts"),
      "utf8"
    );
    expect(networkActionsSource).toContain('revalidatePath("/pitches")');

    const msgAttachmentsSource = fs.readFileSync(
      path.join(process.cwd(), "src/features/messaging/attachments.ts"),
      "utf8"
    );
    expect(msgAttachmentsSource).toContain('redirect: "error"');
    expect(msgAttachmentsSource).toContain("AbortSignal.timeout");
  });
});
