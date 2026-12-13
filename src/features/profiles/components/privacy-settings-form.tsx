"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Loader2, Shield } from "lucide-react";
import type { DmPolicyEnum, Profile, VisibilityEnum } from "@/types/database.types";
import { Button } from "@/components/ui/button";
import { FieldLabel, SelectField } from "@/components/ui/fields";
import { ToggleSwitch } from "@/components/ui/switch";
import {
  Panel,
  PanelBody,
  PanelHeader,
  PanelSubtitle,
  PanelTitle,
} from "@/components/ui/surface";
import { unblockUserAction, updatePrivacySettingsAction } from "../actions";
import type { BlockedAccountEntry } from "../queries";

interface PrivacySettingsFormProps {
  profile: Profile;
  blockedUsers: BlockedAccountEntry[];
}

export function PrivacySettingsForm({
  profile,
  blockedUsers,
}: PrivacySettingsFormProps) {
  const router = useRouter();
  const [visibility, setVisibility] = React.useState<VisibilityEnum>(
    profile.account_visibility
  );
  const [dmPolicy, setDmPolicy] = React.useState<DmPolicyEnum>(profile.dm_policy);
  const [searchIndexable, setSearchIndexable] = React.useState(
    profile.search_indexable
  );
  const [saving, setSaving] = React.useState(false);
  const [message, setMessage] = React.useState<string | null>(null);
  const [unblockingId, setUnblockingId] = React.useState<string | null>(null);
  const [unblockError, setUnblockError] = React.useState<string | null>(null);

  async function onSubmit(event: React.FormEvent) {
    event.preventDefault();
    setSaving(true);
    setMessage(null);
    const res = await updatePrivacySettingsAction({
      accountVisibility: visibility,
      dmPolicy,
      searchIndexable,
    });
    setSaving(false);
    setMessage(res.ok ? (res.message ?? "Saved.") : res.error);
    router.refresh();
  }

  async function handleUnblock(blockedId: string) {
    setUnblockingId(blockedId);
    setUnblockError(null);
    const res = await unblockUserAction(blockedId);
    setUnblockingId(null);
    if (!res.ok) {
      setUnblockError(res.error);
      return;
    }
    router.refresh();
  }

  return (
    <div className="space-y-5">
      <Panel>
        <PanelHeader>
          <div className="flex items-center gap-2">
            <Shield className="h-5 w-5 text-accent" />
            <PanelTitle>Visibility &amp; Messaging Controls</PanelTitle>
          </div>
          <PanelSubtitle>
            Enforced directly by PostgreSQL Row Level Security across the platform.
          </PanelSubtitle>
        </PanelHeader>
        <PanelBody>
          <form onSubmit={onSubmit} className="space-y-5">
            <div className="space-y-1.5">
              <FieldLabel htmlFor="priv-vis">Profile visibility</FieldLabel>
              <SelectField
                id="priv-vis"
                value={visibility}
                onChange={(e) => setVisibility(e.target.value as VisibilityEnum)}
              >
                <option value="public">
                  Public — Discoverable across The Founders
                </option>
                <option value="connections_only">
                  Connections only — Visible to approved connections
                </option>
                <option value="private">
                  Private — Visible only to you
                </option>
              </SelectField>
            </div>

            <div className="space-y-1.5">
              <FieldLabel htmlFor="priv-dm">Direct message permissions</FieldLabel>
              <SelectField
                id="priv-dm"
                value={dmPolicy}
                onChange={(e) => setDmPolicy(e.target.value as DmPolicyEnum)}
              >
                <option value="everyone">Everyone on The Founders</option>
                <option value="connections_only">Mutual connections only</option>
                <option value="no_one">Disable new direct messages</option>
              </SelectField>
            </div>

            <div className="flex items-center justify-between gap-4 rounded-xl border border-border bg-surface p-4">
              <div>
                <p className="text-sm font-medium text-ink">
                  Allow external search engine indexing
                </p>
                <p className="text-xs text-ink-muted">
                  When disabled, your public profile emits a{" "}
                  <code className="font-mono">noindex</code> directive.
                </p>
              </div>
              <ToggleSwitch
                checked={searchIndexable}
                onCheckedChange={setSearchIndexable}
                aria-label="Allow search engine indexing"
              />
            </div>

            {message ? (
              <p className="text-xs font-medium text-accent">{message}</p>
            ) : null}

            <div className="flex justify-end">
              <Button type="submit" disabled={saving}>
                {saving ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Saving...
                  </>
                ) : (
                  "Save privacy settings"
                )}
              </Button>
            </div>
          </form>
        </PanelBody>
      </Panel>

      <Panel>
        <PanelHeader>
          <PanelTitle>Blocked Accounts</PanelTitle>
          <PanelSubtitle>
            Blocked accounts cannot view your profile, posts, or message you.
          </PanelSubtitle>
        </PanelHeader>
        <PanelBody className="space-y-3">
          {unblockError ? (
            <p role="alert" className="text-xs font-medium text-danger">
              {unblockError}
            </p>
          ) : null}
          {blockedUsers.length === 0 ? (
            <p className="text-sm text-ink-muted">
              You have not blocked any accounts.
            </p>
          ) : (
            <ul className="space-y-2.5">
              {blockedUsers.map((entry) => (
                <li
                  key={entry.blockedId}
                  className="flex items-center justify-between gap-3 rounded-xl border border-border bg-surface px-4 py-2.5 text-sm"
                >
                  <div className="min-w-0">
                    {entry.fullName || entry.username ? (
                      <div className="flex flex-wrap items-baseline gap-1.5">
                        <p className="truncate font-medium text-ink">
                          {entry.fullName || `@${entry.username}`}
                        </p>
                        {entry.username ? (
                          <span className="text-xs text-ink-muted">
                            @{entry.username}
                          </span>
                        ) : null}
                      </div>
                    ) : (
                      <p className="font-mono text-xs text-ink">
                        Account {entry.blockedId.slice(0, 8)}...
                      </p>
                    )}
                    <p className="text-xs text-ink-subtle">
                      Blocked on {new Date(entry.createdAt).toLocaleDateString()}
                    </p>
                  </div>
                  <Button
                    type="button"
                    tone="outline"
                    size="sm"
                    disabled={unblockingId !== null}
                    onClick={() => handleUnblock(entry.blockedId)}
                  >
                    {unblockingId === entry.blockedId ? "Unblocking..." : "Unblock"}
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </PanelBody>
      </Panel>
    </div>
  );
}
