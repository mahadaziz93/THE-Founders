"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  BadgeCheck,
  Ban,
  Camera,
  ExternalLink,
  Github,
  Globe,
  Linkedin,
  Loader2,
  MapPin,
  Pencil,
} from "lucide-react";
import type { Profile } from "@/types/database.types";
import {
  formatCompactNumber,
  ROLE_LABELS,
  sanitizeExternalUrl,
} from "@/lib/utils";
import { UserAvatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Panel, PillBadge } from "@/components/ui/surface";
import { RelationshipActions } from "@/features/network/components/relationship-actions";
import type { RelationshipState } from "@/features/network/types";
import { DirectMessageButton } from "@/features/messaging/components/direct-message-button";
import type { DirectMessageEligibility } from "@/features/messaging/ui-state";
import { blockUserAction, uploadProfileImageAction } from "../actions";

interface ProfileHeaderProps {
  profile: Profile;
  avatarUrl: string | null;
  coverUrl: string | null;
  isOwnProfile: boolean;
  viewerId: string | null;
  relationship: RelationshipState;
  networkSchemaReady: boolean;
  dmEligibility?: DirectMessageEligibility;
}

export function ProfileHeader({
  profile,
  avatarUrl,
  coverUrl,
  isOwnProfile,
  viewerId,
  relationship,
  networkSchemaReady,
  dmEligibility = "hidden",
}: ProfileHeaderProps) {
  const router = useRouter();
  const [liveAvatar, setLiveAvatar] = React.useState(avatarUrl);
  const [liveCover, setLiveCover] = React.useState(coverUrl);
  const [uploading, setUploading] = React.useState<"avatar" | "cover" | null>(
    null
  );
  const [statusMessage, setStatusMessage] = React.useState<string | null>(null);
  const [blocking, setBlocking] = React.useState(false);

  const avatarInputRef = React.useRef<HTMLInputElement>(null);
  const coverInputRef = React.useRef<HTMLInputElement>(null);

  async function handleImagePick(
    kind: "avatar" | "cover",
    event: React.ChangeEvent<HTMLInputElement>
  ) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;

    setUploading(kind);
    setStatusMessage(null);

    const formData = new FormData();
    formData.append("kind", kind);
    formData.append("file", file);

    const result = await uploadProfileImageAction(formData);
    setUploading(null);

    if (!result.ok) {
      setStatusMessage(result.error);
      return;
    }

    if (kind === "avatar") {
      setLiveAvatar(result.data.url);
    } else {
      setLiveCover(result.data.url);
    }
    router.refresh();
  }

  async function handleBlock() {
    if (!window.confirm(`Block @${profile.username}? You will no longer see each other.`)) {
      return;
    }
    setBlocking(true);
    const result = await blockUserAction(profile.id);
    setBlocking(false);
    if (result.ok) {
      router.push("/feed");
      router.refresh();
    } else {
      setStatusMessage(result.error);
    }
  }

  const website = sanitizeExternalUrl(profile.website_url);
  const linkedin = sanitizeExternalUrl(profile.linkedin_url);
  const github = sanitizeExternalUrl(profile.github_url);
  const xLink = sanitizeExternalUrl(profile.x_url);

  return (
    <Panel className="overflow-hidden">
      {/* Cover Banner */}
      <div className="relative h-36 bg-gradient-to-r from-accent/20 via-accent/10 to-surface-subtle sm:h-48">
        {liveCover ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={liveCover}
            alt={`${profile.full_name || profile.username} cover banner`}
            className="h-full w-full object-cover"
          />
        ) : null}

        {isOwnProfile ? (
          <>
            <input
              ref={coverInputRef}
              type="file"
              accept="image/jpeg,image/png,image/webp"
              className="hidden"
              onChange={(e) => handleImagePick("cover", e)}
            />
            <Button
              type="button"
              tone="secondary"
              size="sm"
              disabled={uploading !== null}
              onClick={() => coverInputRef.current?.click()}
              className="absolute right-3 top-3 bg-surface-elevated/90 backdrop-blur"
            >
              {uploading === "cover" ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Camera className="h-3.5 w-3.5" />
              )}
              <span>{uploading === "cover" ? "Uploading..." : "Edit cover"}</span>
            </Button>
          </>
        ) : null}
      </div>

      {/* Identity Block */}
      <div className="px-5 pb-6 sm:px-6">
        <div className="-mt-12 flex flex-wrap items-end justify-between gap-4">
          <div className="relative">
            <UserAvatar
              src={liveAvatar}
              name={profile.full_name || profile.username}
              size="xl"
              className="ring-4 ring-surface-elevated"
            />
            {isOwnProfile ? (
              <>
                <input
                  ref={avatarInputRef}
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  className="hidden"
                  onChange={(e) => handleImagePick("avatar", e)}
                />
                <button
                  type="button"
                  onClick={() => avatarInputRef.current?.click()}
                  disabled={uploading !== null}
                  aria-label="Upload profile photo"
                  className="absolute bottom-0 right-0 flex h-8 w-8 items-center justify-center rounded-full border border-border bg-surface-elevated text-ink shadow-sm transition-colors hover:bg-surface-subtle focus-ring"
                >
                  {uploading === "avatar" ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Camera className="h-4 w-4" />
                  )}
                </button>
              </>
            ) : null}
          </div>

          <div className="flex flex-wrap items-center gap-2 pt-2">
            {isOwnProfile ? (
              <Button asChild tone="outline" size="sm">
                <Link href="/settings">
                  <Pencil className="h-3.5 w-3.5" />
                  Edit profile
                </Link>
              </Button>
            ) : viewerId ? (
              <div className="flex flex-wrap items-start gap-2">
                <RelationshipActions
                  targetUserId={profile.id}
                  targetName={profile.full_name || `@${profile.username}`}
                  initialState={relationship}
                  allowIntroNote
                  disabled={!networkSchemaReady}
                />
                <DirectMessageButton
                  targetUserId={profile.id}
                  targetName={profile.full_name || `@${profile.username}`}
                  eligibility={dmEligibility}
                  disabled={!networkSchemaReady}
                />
                <Button
                  type="button"
                  tone="ghost"
                  size="sm"
                  onClick={handleBlock}
                  disabled={blocking}
                  className="text-ink-muted hover:text-danger"
                >
                  <Ban className="h-3.5 w-3.5" />
                  {blocking ? "Blocking..." : "Block"}
                </Button>
              </div>
            ) : (
              <Button asChild size="sm">
                <Link href={`/login?next=${encodeURIComponent(`/u/${profile.username}`)}`}>
                  Sign in to connect
                </Link>
              </Button>
            )}
          </div>
        </div>

        {statusMessage ? (
          <p role="alert" className="mt-3 text-xs font-medium text-danger">
            {statusMessage}
          </p>
        ) : null}

        <div className="mt-4 space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="font-display text-2xl font-bold tracking-tight text-ink">
              {profile.full_name || `@${profile.username}`}
            </h1>
            {profile.is_verified ? (
              <BadgeCheck
                aria-label="Verified founder"
                className="h-5 w-5 text-accent"
              />
            ) : null}
            <PillBadge tone="accent">
              {ROLE_LABELS[profile.primary_role] ?? "Founder"}
            </PillBadge>
            {!isOwnProfile && relationship.isFollowedBy ? (
              <PillBadge tone="neutral">Follows you</PillBadge>
            ) : null}
          </div>

          <p className="text-sm text-ink-muted">@{profile.username}</p>

          {profile.headline ? (
            <p className="text-base font-medium text-ink">{profile.headline}</p>
          ) : null}

          {profile.bio ? (
            <p className="max-w-2xl whitespace-pre-line text-sm leading-relaxed text-ink-muted">
              {profile.bio}
            </p>
          ) : null}

          {/* Location & External Links */}
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 pt-1 text-xs text-ink-muted">
            {profile.location ? (
              <span className="inline-flex items-center gap-1">
                <MapPin className="h-3.5 w-3.5 text-ink-subtle" />
                {profile.location}
              </span>
            ) : null}
            {website ? (
              <a
                href={website}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-accent hover:underline"
              >
                <Globe className="h-3.5 w-3.5" />
                Website
              </a>
            ) : null}
            {linkedin ? (
              <a
                href={linkedin}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 hover:text-ink"
              >
                <Linkedin className="h-3.5 w-3.5" />
                LinkedIn
              </a>
            ) : null}
            {github ? (
              <a
                href={github}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 hover:text-ink"
              >
                <Github className="h-3.5 w-3.5" />
                GitHub
              </a>
            ) : null}
            {xLink ? (
              <a
                href={xLink}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 hover:text-ink"
              >
                <ExternalLink className="h-3.5 w-3.5" />
                X / Social
              </a>
            ) : null}
          </div>

          {/* Graph Counters */}
          <div className="flex flex-wrap items-center gap-5 pt-2 text-sm">
            <span>
              <strong className="font-semibold text-ink">
                {formatCompactNumber(profile.connections_count)}
              </strong>{" "}
              <span className="text-ink-muted">Connections</span>
            </span>
            <span>
              <strong className="font-semibold text-ink">
                {formatCompactNumber(profile.followers_count)}
              </strong>{" "}
              <span className="text-ink-muted">Followers</span>
            </span>
            <span>
              <strong className="font-semibold text-ink">
                {formatCompactNumber(profile.following_count)}
              </strong>{" "}
              <span className="text-ink-muted">Following</span>
            </span>
          </div>

          {/* Open To & Industries */}
          {profile.open_to.length > 0 || profile.industries.length > 0 ? (
            <div className="flex flex-wrap gap-1.5 pt-2">
              {profile.open_to.map((item) => (
                <PillBadge key={`open-${item}`} tone="success">
                  Open to: {item}
                </PillBadge>
              ))}
              {profile.industries.map((ind) => (
                <PillBadge key={`ind-${ind}`} tone="neutral">
                  {ind}
                </PillBadge>
              ))}
            </div>
          ) : null}
        </div>
      </div>
    </Panel>
  );
}
