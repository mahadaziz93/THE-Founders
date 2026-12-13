"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowLeft,
  BadgeCheck,
  Briefcase,
  Check,
  ExternalLink,
  Globe,
  KeyRound,
  Loader2,
  Lock,
  MapPin,
  MessageSquare,
  Pencil,
  Send,
  ShieldCheck,
  Trash2,
  UserPlus,
  X,
} from "lucide-react";
import { UserAvatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import {
  FieldError,
  FieldLabel,
  SelectField,
  TextAreaField,
  TextField,
} from "@/components/ui/fields";
import {
  Panel,
  PanelBody,
  PanelHeader,
  PanelSubtitle,
  PanelTitle,
  PillBadge,
} from "@/components/ui/surface";
import type {
  PitchAccessStatusEnum,
  PitchInterestStatusEnum,
  PitchInterestTypeEnum,
  PitchStatusEnum,
} from "@/types/database.types";
import {
  contactPitchFounderAction,
  deletePitchAction,
  grantPitchAccessAction,
  requestPitchAccessAction,
  respondToPitchAccessAction,
  submitPitchInterestAction,
  updateOwnPitchInterestAction,
  updatePitchInterestStatusAction,
  updatePitchStatusAction,
  withdrawPitchAccessRequestAction,
  withdrawPitchInterestAction,
} from "../actions";
import {
  ACCESS_STATUS_LABELS,
  ACCESS_STATUS_TONES,
  formatFundingRange,
  formatUtcDate,
  INTEREST_STATUS_LABELS,
  INTEREST_TYPE_LABELS,
  parsePitchDescription,
  STAGE_LABELS,
  STATUS_BADGE_TONES,
  STATUS_LABELS,
} from "../format";
import {
  ALLOWED_PITCH_STATUS_TRANSITIONS,
  PITCH_INTEREST_STATUSES,
  PITCH_INTEREST_TYPES,
  uuidSchema,
} from "../schemas";
import type {
  PitchAccessGrantItem,
  PitchAccessGrantSummary,
  PitchDetail,
  PitchInterestItem,
  PitchInterestSummary,
} from "../types";
import { PitchDocumentsManager } from "./pitch-documents-manager";

interface PitchDetailViewProps {
  pitch: PitchDetail;
  initialFounderGrants?: PitchAccessGrantItem[];
  initialFounderInterests?: PitchInterestItem[];
}

function computeFutureIsoDays(days: string): string | null {
  const num = Number(days);
  if (!Number.isFinite(num) || num <= 0) return null;
  return new Date(Date.now() + num * 24 * 60 * 60 * 1000).toISOString();
}

export function PitchDetailView({
  pitch,
  initialFounderGrants = [],
  initialFounderInterests = [],
}: PitchDetailViewProps) {
  const router = useRouter();
  const narrative = React.useMemo(
    () => parsePitchDescription(pitch.description),
    [pitch.description]
  );

  // Pitch lifecycle state (owner)
  const [pitchStatus, setPitchStatus] = React.useState<PitchStatusEnum>(
    pitch.status
  );
  const [statusBusy, setStatusBusy] = React.useState<PitchStatusEnum | null>(
    null
  );
  const [confirmDelete, setConfirmDelete] = React.useState(false);
  const [deletingPitch, setDeletingPitch] = React.useState(false);
  const [ownerError, setOwnerError] = React.useState<string | null>(null);

  // Viewer access request state
  const [viewerGrant, setViewerGrant] =
    React.useState<PitchAccessGrantSummary | null>(pitch.viewerAccessGrant);
  const [requestNote, setRequestNote] = React.useState("");
  const [accessBusy, setAccessBusy] = React.useState(false);
  const [accessError, setAccessError] = React.useState<string | null>(null);
  const [accessMessage, setAccessMessage] = React.useState<string | null>(null);

  // Viewer interest inquiry state
  const [viewerInterest, setViewerInterest] =
    React.useState<PitchInterestSummary | null>(pitch.viewerInterest);
  const [interestType, setInterestType] =
    React.useState<PitchInterestTypeEnum>(
      pitch.viewerInterest?.interestType ?? "investor"
    );
  const [interestMessage, setInterestMessage] = React.useState(
    pitch.viewerInterest?.message ?? ""
  );
  const [editingInterest, setEditingInterest] = React.useState(false);
  const [interestBusy, setInterestBusy] = React.useState(false);
  const [interestError, setInterestError] = React.useState<string | null>(null);
  const [interestFeedback, setInterestFeedback] = React.useState<string | null>(
    null
  );

  // Founder contact (Stage 2 messaging delegation)
  const [contactBusy, setContactBusy] = React.useState(false);
  const [contactError, setContactError] = React.useState<string | null>(null);

  // Owner grants & interests management
  const [grants, setGrants] =
    React.useState<PitchAccessGrantItem[]>(initialFounderGrants);
  const [grantExpiryDays, setGrantExpiryDays] = React.useState<
    Record<string, string>
  >({});
  const [grantBusyId, setGrantBusyId] = React.useState<string | null>(null);
  const [grantManageError, setGrantManageError] = React.useState<string | null>(
    null
  );
  const [directGranteeId, setDirectGranteeId] = React.useState("");
  const [directExpiryDays, setDirectExpiryDays] = React.useState("30");
  const [directGrantBusy, setDirectGrantBusy] = React.useState(false);
  const [directGrantMessage, setDirectGrantMessage] = React.useState<
    string | null
  >(null);

  const [interests, setInterests] = React.useState<PitchInterestItem[]>(
    initialFounderInterests
  );
  const [interestStatusBusyId, setInterestStatusBusyId] = React.useState<
    string | null
  >(null);

  React.useEffect(() => {
    setPitchStatus(pitch.status);
    setViewerGrant(pitch.viewerAccessGrant);
    setViewerInterest(pitch.viewerInterest);
  }, [pitch]);

  React.useEffect(() => {
    setGrants(initialFounderGrants);
  }, [initialFounderGrants]);

  React.useEffect(() => {
    setInterests(initialFounderInterests);
  }, [initialFounderInterests]);

  const fundingLabel = formatFundingRange({
    fundingSeeking: pitch.fundingSeeking,
    minUsd: pitch.fundingAmountMinUsd,
    maxUsd: pitch.fundingAmountMaxUsd,
    currency: pitch.fundingCurrency,
    roundLabel: pitch.fundingRoundLabel,
  });

  const safeWebsiteHref =
    pitch.websiteUrl && /^https?:\/\//i.test(pitch.websiteUrl)
      ? pitch.websiteUrl
      : null;

  const canRequestDeckAccess =
    !pitch.isOwner &&
    !pitch.canDownloadDocuments &&
    pitch.visibility === "public" &&
    pitchStatus === "active" &&
    pitch.deckAccessMode === "request_only" &&
    !viewerGrant;

  const allowedTransitions = ALLOWED_PITCH_STATUS_TRANSITIONS[pitchStatus];
  const canApproveGrants =
    pitchStatus === "active" ||
    pitchStatus === "paused" ||
    pitchStatus === "funded";

  function getGrantDisplayBadge(grant: {
    status: PitchAccessStatusEnum;
    isActiveApproval: boolean;
  }): {
    label: string;
    tone: "neutral" | "accent" | "success" | "warning" | "danger";
  } {
    if (grant.status === "approved" && !grant.isActiveApproval) {
      return { label: "Expired", tone: "warning" };
    }
    return {
      label: ACCESS_STATUS_LABELS[grant.status],
      tone: ACCESS_STATUS_TONES[grant.status],
    };
  }

  async function handleStatusTransition(next: PitchStatusEnum) {
    if (statusBusy) return;
    setStatusBusy(next);
    setOwnerError(null);
    const res = await updatePitchStatusAction({
      pitchId: pitch.id,
      status: next,
    });
    setStatusBusy(null);
    if (!res.ok) {
      setOwnerError(res.error);
      return;
    }
    setPitchStatus(res.data.status);
    router.refresh();
  }

  async function handleDeletePitch() {
    if (deletingPitch) return;
    setDeletingPitch(true);
    setOwnerError(null);
    const res = await deletePitchAction({ pitchId: pitch.id });
    setDeletingPitch(false);
    if (!res.ok) {
      setOwnerError(res.error);
      return;
    }
    router.push("/pitches/mine");
    router.refresh();
  }

  async function handleRequestAccess(e: React.FormEvent) {
    e.preventDefault();
    if (accessBusy) return;
    setAccessBusy(true);
    setAccessError(null);
    setAccessMessage(null);
    const res = await requestPitchAccessAction({
      pitchId: pitch.id,
      requestNote: requestNote.trim() || null,
    });
    setAccessBusy(false);
    if (!res.ok) {
      setAccessError(res.error);
      return;
    }
    setViewerGrant(res.data.grant);
    setRequestNote("");
    setAccessMessage("Access request sent to the founder.");
    router.refresh();
  }

  async function handleWithdrawAccess() {
    if (!viewerGrant || accessBusy) return;
    setAccessBusy(true);
    setAccessError(null);
    setAccessMessage(null);
    const res = await withdrawPitchAccessRequestAction({
      grantId: viewerGrant.id,
    });
    setAccessBusy(false);
    if (!res.ok) {
      setAccessError(res.error);
      return;
    }
    setViewerGrant(null);
    setAccessMessage("Access request withdrawn.");
    router.refresh();
  }

  async function handleSubmitOrUpdateInterest(e: React.FormEvent) {
    e.preventDefault();
    if (interestBusy) return;
    setInterestBusy(true);
    setInterestError(null);
    setInterestFeedback(null);

    if (viewerInterest && editingInterest) {
      const res = await updateOwnPitchInterestAction({
        interestId: viewerInterest.id,
        interestType,
        message: interestMessage,
      });
      setInterestBusy(false);
      if (!res.ok) {
        setInterestError(res.error);
        return;
      }
      setViewerInterest(res.data.interest);
      setEditingInterest(false);
      setInterestFeedback("Interest inquiry updated.");
      router.refresh();
      return;
    }

    const res = await submitPitchInterestAction({
      pitchId: pitch.id,
      interestType,
      message: interestMessage,
    });
    setInterestBusy(false);
    if (!res.ok) {
      setInterestError(res.error);
      return;
    }
    setViewerInterest(res.data.interest);
    setInterestFeedback("Your interest has been shared with the founder.");
    router.refresh();
  }

  async function handleWithdrawInterest() {
    if (!viewerInterest || interestBusy) return;
    setInterestBusy(true);
    setInterestError(null);
    setInterestFeedback(null);
    const res = await withdrawPitchInterestAction({
      interestId: viewerInterest.id,
    });
    setInterestBusy(false);
    if (!res.ok) {
      setInterestError(res.error);
      return;
    }
    setViewerInterest(null);
    setEditingInterest(false);
    setInterestMessage("");
    setInterestFeedback("Interest inquiry withdrawn.");
    router.refresh();
  }

  async function handleContactFounder() {
    if (contactBusy) return;
    setContactBusy(true);
    setContactError(null);
    const res = await contactPitchFounderAction({ pitchId: pitch.id });
    setContactBusy(false);
    if (!res.ok) {
      setContactError(res.error);
      return;
    }
    router.push(`/messages/${res.data.conversationId}`);
  }

  async function handleRespondGrant(
    grant: PitchAccessGrantItem,
    decision: Extract<PitchAccessStatusEnum, "approved" | "declined" | "revoked">
  ) {
    if (grantBusyId) return;
    setGrantBusyId(grant.id);
    setGrantManageError(null);
    const days = grantExpiryDays[grant.id] ?? "30";
    const expiresAt =
      decision === "approved" ? computeFutureIsoDays(days) : undefined;

    const res = await respondToPitchAccessAction({
      grantId: grant.id,
      decision,
      expiresAt,
    });
    setGrantBusyId(null);

    if (!res.ok) {
      setGrantManageError(res.error);
      return;
    }

    setGrants((prev) =>
      prev.map((item) =>
        item.id === grant.id ? { ...item, ...res.data.grant } : item
      )
    );
    router.refresh();
  }

  async function handleDirectGrant(e: React.FormEvent) {
    e.preventDefault();
    const targetId = directGranteeId.trim();
    if (!targetId || directGrantBusy) return;
    if (!uuidSchema.safeParse(targetId).success) {
      setGrantManageError("Enter a valid member UUID to grant direct access.");
      return;
    }
    if (!canApproveGrants) {
      setGrantManageError(
        "Publish or reactivate this pitch before granting deck access."
      );
      return;
    }
    setDirectGrantBusy(true);
    setGrantManageError(null);
    setDirectGrantMessage(null);

    const res = await grantPitchAccessAction({
      pitchId: pitch.id,
      granteeId: targetId,
      expiresAt: computeFutureIsoDays(directExpiryDays),
    });
    setDirectGrantBusy(false);

    if (!res.ok) {
      setGrantManageError(res.error);
      return;
    }

    setDirectGranteeId("");
    setDirectGrantMessage("Pitch access granted.");
    router.refresh();
  }

  async function handleInterestStatusChange(
    interestId: string,
    status: PitchInterestStatusEnum
  ) {
    if (interestStatusBusyId) return;
    setInterestStatusBusyId(interestId);
    setOwnerError(null);
    const res = await updatePitchInterestStatusAction({ interestId, status });
    setInterestStatusBusyId(null);
    if (!res.ok) {
      setOwnerError(res.error);
      return;
    }
    setInterests((prev) =>
      prev.map((item) =>
        item.id === interestId ? { ...item, status: res.data.interest.status } : item
      )
    );
    router.refresh();
  }

  return (
    <div className="space-y-6">
      {/* Breadcrumb + Owner Top Controls */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Button asChild tone="ghost" size="sm">
          <Link href="/pitches">
            <ArrowLeft className="h-4 w-4" />
            Back to Pitch Vault
          </Link>
        </Button>

        {pitch.isOwner ? (
          <div className="flex flex-wrap items-center gap-2">
            <Button asChild tone="outline" size="sm">
              <Link href="/pitches/mine">Founder Dashboard</Link>
            </Button>
            <Button asChild size="sm">
              <Link href={`/pitches/${pitch.id}/edit`}>
                <Pencil className="h-3.5 w-3.5" />
                Edit Pitch
              </Link>
            </Button>
          </div>
        ) : null}
      </div>

      {/* Pitch Overview Header */}
      <Panel>
        <PanelBody className="space-y-5">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="min-w-0 flex-1 space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <PillBadge tone={STATUS_BADGE_TONES[pitchStatus]}>
                  {STATUS_LABELS[pitchStatus]}
                </PillBadge>
                <PillBadge tone="accent">{STAGE_LABELS[pitch.stage]}</PillBadge>
                <PillBadge tone="neutral">{pitch.industry}</PillBadge>
                {pitch.visibility === "private" ? (
                  <PillBadge tone="warning">
                    <Lock className="h-3 w-3" />
                    Private Vault
                  </PillBadge>
                ) : (
                  <PillBadge tone="neutral">
                    <Globe className="h-3 w-3" />
                    {pitch.deckAccessMode === "open"
                      ? "Public · Open Deck"
                      : "Public · Gated Deck"}
                  </PillBadge>
                )}
              </div>

              <h1 className="font-display text-2xl font-bold tracking-tight text-ink sm:text-3xl">
                {pitch.startupName}
              </h1>
              <p className="text-base text-ink-muted">{pitch.tagline}</p>
            </div>

            {!pitch.isOwner ? (
              <div className="flex shrink-0 flex-col items-end gap-1.5">
                <Button
                  type="button"
                  size="md"
                  disabled={contactBusy}
                  onClick={() => void handleContactFounder()}
                >
                  {contactBusy ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <MessageSquare className="h-4 w-4" />
                  )}
                  Message Founder
                </Button>
                <FieldError message={contactError} />
              </div>
            ) : null}
          </div>

          {/* Metadata Bar */}
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2 rounded-xl border border-border bg-surface-subtle/60 px-4 py-3 text-xs text-ink-muted">
            <span className="inline-flex items-center gap-1.5 font-semibold text-ink">
              <Briefcase className="h-4 w-4 text-accent" />
              {fundingLabel}
            </span>
            {pitch.location ? (
              <span className="inline-flex items-center gap-1">
                <MapPin className="h-3.5 w-3.5 text-ink-subtle" />
                {pitch.location}
              </span>
            ) : null}
            {safeWebsiteHref ? (
              <a
                href={safeWebsiteHref}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 font-medium text-accent hover:underline"
              >
                Website
                <ExternalLink className="h-3 w-3" />
              </a>
            ) : null}
            <span>Published {formatUtcDate(pitch.createdAt)}</span>
          </div>

          {/* Founder Attribution */}
          <div className="flex items-center justify-between gap-3 border-t border-border pt-4">
            <Link
              href={`/u/${pitch.founder.username}`}
              className="flex min-w-0 items-center gap-3 rounded-xl focus-ring"
            >
              <UserAvatar
                src={pitch.founder.avatarUrl}
                name={pitch.founder.fullName}
                size="md"
              />
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <span className="truncate text-sm font-semibold text-ink hover:text-accent">
                    {pitch.founder.fullName}
                  </span>
                  {pitch.founder.isVerified ? (
                    <BadgeCheck className="h-4 w-4 shrink-0 text-accent" />
                  ) : null}
                </div>
                <p className="truncate text-xs text-ink-muted">
                  {pitch.founder.headline || `@${pitch.founder.username}`}
                </p>
              </div>
            </Link>
            <Button asChild tone="outline" size="sm">
              <Link href={`/u/${pitch.founder.username}`}>View Profile</Link>
            </Button>
          </div>
        </PanelBody>
      </Panel>

      {/* Structured Pitch Narrative & Funding */}
      <Panel>
        <PanelHeader>
          <PanelTitle>Startup Overview &amp; Narrative</PanelTitle>
        </PanelHeader>
        <PanelBody className="space-y-5">
          {narrative.problem || narrative.solution ? (
            <div className="grid gap-4 md:grid-cols-2">
              {narrative.problem ? (
                <div className="rounded-xl border border-border bg-surface-subtle/40 p-4">
                  <h3 className="text-xs font-semibold uppercase tracking-wide text-ink-subtle">
                    Problem
                  </h3>
                  <p className="mt-2 whitespace-pre-wrap text-sm leading-relaxed text-ink">
                    {narrative.problem}
                  </p>
                </div>
              ) : null}
              {narrative.solution ? (
                <div className="rounded-xl border border-border bg-surface-subtle/40 p-4">
                  <h3 className="text-xs font-semibold uppercase tracking-wide text-ink-subtle">
                    Solution
                  </h3>
                  <p className="mt-2 whitespace-pre-wrap text-sm leading-relaxed text-ink">
                    {narrative.solution}
                  </p>
                </div>
              ) : null}
            </div>
          ) : null}

          {narrative.businessDetails ? (
            <div className="space-y-1.5">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-ink-subtle">
                Product &amp; Business Model
              </h3>
              <p className="whitespace-pre-wrap text-sm leading-relaxed text-ink">
                {narrative.businessDetails}
              </p>
            </div>
          ) : null}

          {pitch.tractionSummary ? (
            <div className="space-y-1.5 border-t border-border pt-4">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-ink-subtle">
                Traction &amp; Milestones
              </h3>
              <p className="whitespace-pre-wrap text-sm leading-relaxed text-ink">
                {pitch.tractionSummary}
              </p>
            </div>
          ) : null}

          {pitch.useOfFunds ? (
            <div className="space-y-1.5 border-t border-border pt-4">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-ink-subtle">
                Funding Purpose / Use of Funds
              </h3>
              <p className="whitespace-pre-wrap text-sm leading-relaxed text-ink">
                {pitch.useOfFunds}
              </p>
            </div>
          ) : null}
        </PanelBody>
      </Panel>

      {/* Private Documents Section */}
      <PitchDocumentsManager
        pitchId={pitch.id}
        initialDocuments={pitch.documents}
        isOwner={pitch.isOwner}
        canDownloadDocuments={pitch.canDownloadDocuments}
      />

      {/* Non-Owner Panels: Deck Access Request & Interest Submission */}
      {!pitch.isOwner ? (
        <div className="grid gap-6 lg:grid-cols-2">
          {/* Deck Access Panel */}
          <Panel>
            <PanelHeader>
              <PanelTitle>Deck Access Status</PanelTitle>
              <PanelSubtitle>
                {pitch.canDownloadDocuments
                  ? "You can download short-lived links for attached pitch documents above."
                  : "Request founder approval to unlock confidential pitch deck downloads."}
              </PanelSubtitle>
            </PanelHeader>
            <PanelBody className="space-y-3">
              <FieldError message={accessError} />
              {accessMessage ? (
                <p role="status" className="text-xs font-medium text-success">
                  {accessMessage}
                </p>
              ) : null}

              {viewerGrant ? (
                <div className="space-y-3 rounded-xl border border-border bg-surface-subtle/50 p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <PillBadge tone={getGrantDisplayBadge(viewerGrant).tone}>
                      <KeyRound className="h-3 w-3" />
                      {getGrantDisplayBadge(viewerGrant).label}
                    </PillBadge>
                    {viewerGrant.expiresAt ? (
                      <span className="text-xs text-ink-subtle">
                        {viewerGrant.status === "approved" &&
                        !viewerGrant.isActiveApproval
                          ? "Expired"
                          : "Expires"}{" "}
                        {formatUtcDate(viewerGrant.expiresAt)}
                      </span>
                    ) : null}
                  </div>
                  {viewerGrant.requestNote ? (
                    <p className="text-xs text-ink-muted">
                      Your note: {viewerGrant.requestNote}
                    </p>
                  ) : null}
                  {viewerGrant.status === "pending" ? (
                    <Button
                      type="button"
                      tone="outline"
                      size="sm"
                      disabled={accessBusy}
                      onClick={() => void handleWithdrawAccess()}
                    >
                      {accessBusy ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : null}
                      Withdraw Request
                    </Button>
                  ) : null}
                </div>
              ) : canRequestDeckAccess ? (
                <form onSubmit={handleRequestAccess} className="space-y-3">
                  <div className="space-y-1.5">
                    <FieldLabel
                      htmlFor="access-request-note"
                      hint="Optional · up to 500 chars"
                    >
                      Intro note to the founder
                    </FieldLabel>
                    <TextAreaField
                      id="access-request-note"
                      value={requestNote}
                      onChange={(e) => setRequestNote(e.target.value)}
                      placeholder="Share your fund focus, check size, or why you'd like to review the deck."
                      maxLength={500}
                      className="min-h-[84px]"
                    />
                  </div>
                  <Button type="submit" size="sm" disabled={accessBusy}>
                    {accessBusy ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <KeyRound className="h-4 w-4" />
                    )}
                    Request Deck Access
                  </Button>
                </form>
              ) : (
                <div className="flex items-center gap-2 rounded-xl border border-border bg-surface-subtle/50 p-3.5 text-xs text-ink-muted">
                  <ShieldCheck className="h-4 w-4 shrink-0 text-accent" />
                  <span>
                    {pitch.canDownloadDocuments
                      ? "Deck downloads are currently enabled for your account."
                      : "Deck access requests are currently unavailable for this pitch."}
                  </span>
                </div>
              )}
            </PanelBody>
          </Panel>

          {/* Express Interest Panel */}
          <Panel>
            <PanelHeader>
              <PanelTitle>Express Interest</PanelTitle>
              <PanelSubtitle>
                Send a structured inquiry directly to the founder&apos;s Pitch
                Vault inbox.
              </PanelSubtitle>
            </PanelHeader>
            <PanelBody className="space-y-3">
              <FieldError message={interestError} />
              {interestFeedback ? (
                <p role="status" className="text-xs font-medium text-success">
                  {interestFeedback}
                </p>
              ) : null}

              {viewerInterest && !editingInterest ? (
                <div className="space-y-3 rounded-xl border border-border bg-surface-subtle/50 p-4">
                  <div className="flex flex-wrap items-center gap-2">
                    <PillBadge tone="accent">
                      {INTEREST_TYPE_LABELS[viewerInterest.interestType]}
                    </PillBadge>
                    <PillBadge tone="neutral">
                      {INTEREST_STATUS_LABELS[viewerInterest.status]}
                    </PillBadge>
                  </div>
                  <p className="whitespace-pre-wrap text-sm text-ink">
                    {viewerInterest.message}
                  </p>
                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      type="button"
                      tone="outline"
                      size="sm"
                      onClick={() => {
                        setInterestType(viewerInterest.interestType);
                        setInterestMessage(viewerInterest.message);
                        setEditingInterest(true);
                      }}
                    >
                      <Pencil className="h-3.5 w-3.5" />
                      Edit Inquiry
                    </Button>
                    <Button
                      type="button"
                      tone="ghost"
                      size="sm"
                      disabled={interestBusy}
                      onClick={() => void handleWithdrawInterest()}
                    >
                      Withdraw
                    </Button>
                  </div>
                </div>
              ) : (
                <form
                  onSubmit={handleSubmitOrUpdateInterest}
                  className="space-y-3"
                >
                  <div className="space-y-1.5">
                    <FieldLabel htmlFor="interest-type">
                      How would you like to engage?
                    </FieldLabel>
                    <SelectField
                      id="interest-type"
                      value={interestType}
                      onChange={(e) =>
                        setInterestType(e.target.value as PitchInterestTypeEnum)
                      }
                    >
                      {PITCH_INTEREST_TYPES.map((type) => (
                        <option key={type} value={type}>
                          {INTEREST_TYPE_LABELS[type]}
                        </option>
                      ))}
                    </SelectField>
                  </div>

                  <div className="space-y-1.5">
                    <FieldLabel
                      htmlFor="interest-message"
                      hint="10–1,500 chars"
                    >
                      Message to founder *
                    </FieldLabel>
                    <TextAreaField
                      id="interest-message"
                      value={interestMessage}
                      onChange={(e) => setInterestMessage(e.target.value)}
                      placeholder="Introduce yourself and share how you'd like to collaborate, invest, or advise."
                      maxLength={1500}
                      required
                      className="min-h-[96px]"
                    />
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <Button type="submit" size="sm" disabled={interestBusy}>
                      {interestBusy ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <Send className="h-4 w-4" />
                      )}
                      {editingInterest ? "Save Inquiry" : "Submit Interest"}
                    </Button>
                    {editingInterest ? (
                      <Button
                        type="button"
                        tone="ghost"
                        size="sm"
                        onClick={() => setEditingInterest(false)}
                      >
                        Cancel
                      </Button>
                    ) : null}
                  </div>
                </form>
              )}
            </PanelBody>
          </Panel>
        </div>
      ) : (
        /* Owner-Only Management Controls */
        <div className="space-y-6">
          {/* Lifecycle & Danger Zone */}
          <Panel>
            <PanelHeader>
              <PanelTitle>Founder Lifecycle Controls</PanelTitle>
              <PanelSubtitle>
                Manage pitch publishing state or permanently remove this pitch
                from the vault.
              </PanelSubtitle>
            </PanelHeader>
            <PanelBody className="space-y-4">
              <FieldError message={ownerError} />

              <div className="flex flex-wrap items-center gap-2">
                {allowedTransitions.map((nextStatus) => (
                  <Button
                    key={nextStatus}
                    type="button"
                    tone={nextStatus === "active" ? "primary" : "outline"}
                    size="sm"
                    disabled={statusBusy !== null || deletingPitch}
                    onClick={() => void handleStatusTransition(nextStatus)}
                  >
                    {statusBusy === nextStatus ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : null}
                    {nextStatus === "active"
                      ? pitchStatus === "draft"
                        ? "Publish Pitch"
                        : "Set Active"
                      : `Mark ${STATUS_LABELS[nextStatus]}`}
                  </Button>
                ))}

                <div className="ml-auto flex items-center gap-2">
                  {confirmDelete ? (
                    <>
                      <span className="text-xs font-medium text-danger">
                        Delete pitch permanently?
                      </span>
                      <Button
                        type="button"
                        tone="danger"
                        size="sm"
                        disabled={deletingPitch}
                        onClick={() => void handleDeletePitch()}
                      >
                        {deletingPitch ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Trash2 className="h-3.5 w-3.5" />
                        )}
                        Confirm Delete
                      </Button>
                      <Button
                        type="button"
                        tone="ghost"
                        size="sm"
                        disabled={deletingPitch}
                        onClick={() => setConfirmDelete(false)}
                      >
                        Cancel
                      </Button>
                    </>
                  ) : (
                    <Button
                      type="button"
                      tone="ghost"
                      size="sm"
                      onClick={() => setConfirmDelete(true)}
                      className="text-danger hover:bg-danger/10 hover:text-danger"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      Delete Pitch
                    </Button>
                  )}
                </div>
              </div>
            </PanelBody>
          </Panel>

          {/* Access Requests & Grants Manager */}
          <Panel>
            <PanelHeader>
              <PanelTitle>
                Access Requests &amp; Granted Members ({grants.length})
              </PanelTitle>
              <PanelSubtitle>
                Approve or decline incoming requests, revoke active access
                immediately, or grant direct access to eligible members.
              </PanelSubtitle>
            </PanelHeader>
            <PanelBody className="space-y-5">
              <FieldError message={grantManageError} />
              {directGrantMessage ? (
                <p role="status" className="text-xs font-medium text-success">
                  {directGrantMessage}
                </p>
              ) : null}

              {!canApproveGrants ? (
                <p className="rounded-xl border border-warning/30 bg-warning/10 px-3.5 py-2.5 text-xs text-ink">
                  Publish or reactivate this pitch before approving or creating
                  new access grants. You can still decline pending requests or
                  revoke existing access.
                </p>
              ) : null}

              {grants.length === 0 ? (
                <p className="rounded-xl border border-border bg-surface-subtle/50 p-4 text-xs text-ink-muted">
                  No deck access requests or direct grants yet.
                </p>
              ) : (
                <ul className="divide-y divide-border overflow-hidden rounded-xl border border-border">
                  {grants.map((grant) => {
                    const badge = getGrantDisplayBadge(grant);
                    const isExpiredApproval =
                      grant.status === "approved" && !grant.isActiveApproval;
                    return (
                    <li
                      key={grant.id}
                      className="flex flex-wrap items-start justify-between gap-3 bg-surface-elevated p-4"
                    >
                      <div className="flex min-w-0 flex-1 items-start gap-3">
                        <UserAvatar
                          src={grant.grantee.avatarUrl}
                          name={grant.grantee.fullName}
                          size="sm"
                        />
                        <div className="min-w-0 space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <Link
                              href={`/u/${grant.grantee.username}`}
                              className="text-sm font-semibold text-ink hover:text-accent hover:underline"
                            >
                              {grant.grantee.fullName}
                            </Link>
                            <PillBadge tone={badge.tone}>
                              {badge.label}
                            </PillBadge>
                          </div>
                          {grant.requestNote ? (
                            <p className="text-xs text-ink-muted">
                              {grant.requestNote}
                            </p>
                          ) : null}
                          <p className="text-[11px] text-ink-subtle">
                            Requested {formatUtcDate(grant.createdAt)}
                            {grant.expiresAt
                              ? ` · ${isExpiredApproval ? "Expired" : "Expires"} ${formatUtcDate(grant.expiresAt)}`
                              : ""}
                          </p>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        {(grant.status === "pending" ||
                          grant.status === "declined" ||
                          grant.status === "revoked" ||
                          isExpiredApproval) && (
                          <>
                            <SelectField
                              aria-label={`Access duration for ${grant.grantee.fullName}`}
                              value={grantExpiryDays[grant.id] ?? "30"}
                              disabled={!canApproveGrants}
                              onChange={(e) =>
                                setGrantExpiryDays((prev) => ({
                                  ...prev,
                                  [grant.id]: e.target.value,
                                }))
                              }
                              className="h-8 w-28 text-xs"
                            >
                              <option value="7">7 days</option>
                              <option value="30">30 days</option>
                              <option value="90">90 days</option>
                              <option value="0">No expiry</option>
                            </SelectField>
                            <Button
                              type="button"
                              size="sm"
                              disabled={
                                grantBusyId !== null || !canApproveGrants
                              }
                              onClick={() =>
                                void handleRespondGrant(grant, "approved")
                              }
                            >
                              {grantBusyId === grant.id ? (
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                              ) : (
                                <Check className="h-3.5 w-3.5" />
                              )}
                              {grant.status === "pending"
                                ? "Approve"
                                : "Re-approve"}
                            </Button>
                          </>
                        )}

                        {grant.status === "pending" ? (
                          <Button
                            type="button"
                            tone="outline"
                            size="sm"
                            disabled={grantBusyId !== null}
                            onClick={() =>
                              void handleRespondGrant(grant, "declined")
                            }
                          >
                            <X className="h-3.5 w-3.5" />
                            Decline
                          </Button>
                        ) : null}

                        {grant.status === "approved" ? (
                          <Button
                            type="button"
                            tone="danger"
                            size="sm"
                            disabled={grantBusyId !== null}
                            onClick={() =>
                              void handleRespondGrant(grant, "revoked")
                            }
                          >
                            {grantBusyId === grant.id ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <X className="h-3.5 w-3.5" />
                            )}
                            Revoke Access
                          </Button>
                        ) : null}
                      </div>
                    </li>
                    );
                  })}
                </ul>
              )}

              {/* Direct Founder Grant Form (for private pitches or invited members) */}
              <form
                onSubmit={handleDirectGrant}
                className="grid gap-3 rounded-xl border border-border bg-surface-subtle/50 p-4 sm:grid-cols-12"
              >
                <div className="space-y-1 sm:col-span-6">
                  <FieldLabel htmlFor="direct-grantee-id">
                    Grant direct access by member ID
                  </FieldLabel>
                  <TextField
                    id="direct-grantee-id"
                    value={directGranteeId}
                    disabled={!canApproveGrants}
                    onChange={(e) => setDirectGranteeId(e.target.value)}
                    placeholder="Member UUID (e.g. from an inquiry below)"
                  />
                </div>
                <div className="space-y-1 sm:col-span-3">
                  <FieldLabel htmlFor="direct-grant-expiry">
                    Access window
                  </FieldLabel>
                  <SelectField
                    id="direct-grant-expiry"
                    value={directExpiryDays}
                    disabled={!canApproveGrants}
                    onChange={(e) => setDirectExpiryDays(e.target.value)}
                  >
                    <option value="7">7 days</option>
                    <option value="30">30 days</option>
                    <option value="90">90 days</option>
                    <option value="0">No expiry</option>
                  </SelectField>
                </div>
                <div className="flex items-end sm:col-span-3">
                  <Button
                    type="submit"
                    size="md"
                    disabled={
                      directGrantBusy ||
                      !directGranteeId.trim() ||
                      !canApproveGrants
                    }
                    className="w-full"
                  >
                    {directGrantBusy ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <UserPlus className="h-4 w-4" />
                    )}
                    Grant Access
                  </Button>
                </div>
              </form>
            </PanelBody>
          </Panel>

          {/* Received Interest Inquiries */}
          <Panel>
            <PanelHeader>
              <PanelTitle>
                Received Interest Inquiries ({interests.length})
              </PanelTitle>
              <PanelSubtitle>
                Track investor, partner, and advisor inquiries on this pitch.
              </PanelSubtitle>
            </PanelHeader>
            <PanelBody>
              {interests.length === 0 ? (
                <p className="rounded-xl border border-border bg-surface-subtle/50 p-4 text-xs text-ink-muted">
                  No interest inquiries received yet.
                </p>
              ) : (
                <ul className="divide-y divide-border overflow-hidden rounded-xl border border-border">
                  {interests.map((item) => (
                    <li
                      key={item.id}
                      className="flex flex-wrap items-start justify-between gap-4 bg-surface-elevated p-4"
                    >
                      <div className="flex min-w-0 flex-1 items-start gap-3">
                        <UserAvatar
                          src={item.interestedUser.avatarUrl}
                          name={item.interestedUser.fullName}
                          size="sm"
                        />
                        <div className="min-w-0 space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <Link
                              href={`/u/${item.interestedUser.username}`}
                              className="text-sm font-semibold text-ink hover:text-accent hover:underline"
                            >
                              {item.interestedUser.fullName}
                            </Link>
                            <PillBadge tone="accent">
                              {INTEREST_TYPE_LABELS[item.interestType]}
                            </PillBadge>
                          </div>
                          <p className="whitespace-pre-wrap text-xs leading-relaxed text-ink-muted">
                            {item.message}
                          </p>
                          <p className="text-[11px] text-ink-subtle">
                            Submitted {formatUtcDate(item.createdAt)}
                          </p>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <SelectField
                          aria-label={`Inquiry status for ${item.interestedUser.fullName}`}
                          value={item.status}
                          disabled={interestStatusBusyId === item.id}
                          onChange={(e) =>
                            void handleInterestStatusChange(
                              item.id,
                              e.target.value as PitchInterestStatusEnum
                            )
                          }
                          className="h-8 w-32 text-xs"
                        >
                          {PITCH_INTEREST_STATUSES.map((st) => (
                            <option key={st} value={st}>
                              {INTEREST_STATUS_LABELS[st]}
                            </option>
                          ))}
                        </SelectField>
                        {item.conversationId ? (
                          <Button asChild tone="outline" size="sm">
                            <Link href={`/messages/${item.conversationId}`}>
                              Chat
                            </Link>
                          </Button>
                        ) : null}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </PanelBody>
          </Panel>
        </div>
      )}
    </div>
  );
}
