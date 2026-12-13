"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Check, Loader2 } from "lucide-react";
import type { Profile, UserRoleEnum } from "@/types/database.types";
import {
  cn,
  INDUSTRY_OPTIONS,
  normalizeUsername,
  OPEN_TO_OPTIONS,
  ROLE_LABELS,
} from "@/lib/utils";
import { USER_ROLE_VALUES } from "@/features/auth/schemas";
import { Button } from "@/components/ui/button";
import {
  FieldError,
  FieldLabel,
  SelectField,
  TextAreaField,
  TextField,
} from "@/components/ui/fields";
import { Panel, PanelBody, PanelHeader, PanelTitle } from "@/components/ui/surface";
import { updateProfileAction } from "../actions";

export function ProfileEditForm({ profile }: { profile: Profile }) {
  const router = useRouter();
  const [fullName, setFullName] = React.useState(profile.full_name);
  const [username, setUsername] = React.useState(profile.username);
  const [primaryRole, setPrimaryRole] = React.useState<UserRoleEnum>(
    profile.primary_role
  );
  const [headline, setHeadline] = React.useState(profile.headline ?? "");
  const [bio, setBio] = React.useState(profile.bio ?? "");
  const [location, setLocation] = React.useState(profile.location ?? "");
  const [websiteUrl, setWebsiteUrl] = React.useState(profile.website_url ?? "");
  const [linkedinUrl, setLinkedinUrl] = React.useState(profile.linkedin_url ?? "");
  const [githubUrl, setGithubUrl] = React.useState(profile.github_url ?? "");
  const [xUrl, setXUrl] = React.useState(profile.x_url ?? "");
  const [industries, setIndustries] = React.useState<string[]>(
    profile.industries ?? []
  );
  const [openTo, setOpenTo] = React.useState<string[]>(profile.open_to ?? []);

  const [saving, setSaving] = React.useState(false);
  const [feedback, setFeedback] = React.useState<{
    type: "ok" | "err";
    text: string;
  } | null>(null);
  const [fieldErrors, setFieldErrors] = React.useState<
    Record<string, string[] | undefined>
  >({});

  function toggleTag(
    setFn: React.Dispatch<React.SetStateAction<string[]>>,
    value: string
  ) {
    setFn((prev) =>
      prev.includes(value)
        ? prev.filter((item) => item !== value)
        : prev.length < 10
          ? [...prev, value]
          : prev
    );
  }

  async function onSubmit(event: React.FormEvent) {
    event.preventDefault();
    setSaving(true);
    setFeedback(null);
    setFieldErrors({});

    const res = await updateProfileAction({
      username: normalizeUsername(username),
      fullName,
      primaryRole,
      headline,
      bio,
      location,
      websiteUrl,
      linkedinUrl,
      githubUrl,
      xUrl,
      industries,
      openTo,
    });

    setSaving(false);
    if (!res.ok) {
      setFeedback({ type: "err", text: res.error });
      setFieldErrors(res.fieldErrors ?? {});
      return;
    }

    setFeedback({ type: "ok", text: res.message ?? "Profile updated." });
    router.refresh();
  }

  return (
    <Panel>
      <PanelHeader>
        <PanelTitle>Public Founder Profile</PanelTitle>
      </PanelHeader>
      <PanelBody>
        <form onSubmit={onSubmit} className="space-y-5">
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <FieldLabel htmlFor="edit-fullname">Full name</FieldLabel>
              <TextField
                id="edit-fullname"
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                required
              />
              <FieldError message={fieldErrors.fullName?.[0]} />
            </div>

            <div className="space-y-1.5">
              <FieldLabel htmlFor="edit-username">Handle (@username)</FieldLabel>
              <TextField
                id="edit-username"
                value={username}
                onChange={(e) => setUsername(normalizeUsername(e.target.value))}
                required
              />
              <FieldError message={fieldErrors.username?.[0]} />
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <FieldLabel htmlFor="edit-role">Primary role</FieldLabel>
              <SelectField
                id="edit-role"
                value={primaryRole}
                onChange={(e) => setPrimaryRole(e.target.value as UserRoleEnum)}
              >
                {USER_ROLE_VALUES.map((role) => (
                  <option key={role} value={role}>
                    {ROLE_LABELS[role]}
                  </option>
                ))}
              </SelectField>
            </div>

            <div className="space-y-1.5">
              <FieldLabel htmlFor="edit-location">Location</FieldLabel>
              <TextField
                id="edit-location"
                value={location}
                onChange={(e) => setLocation(e.target.value)}
                placeholder="Austin, TX · Remote"
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <FieldLabel htmlFor="edit-headline" hint={`${headline.length}/160`}>
              Headline
            </FieldLabel>
            <TextField
              id="edit-headline"
              maxLength={160}
              value={headline}
              onChange={(e) => setHeadline(e.target.value)}
              placeholder="Founder & CEO at ..."
            />
          </div>

          <div className="space-y-1.5">
            <FieldLabel htmlFor="edit-bio" hint={`${bio.length}/1500`}>
              Bio
            </FieldLabel>
            <TextAreaField
              id="edit-bio"
              maxLength={1500}
              value={bio}
              onChange={(e) => setBio(e.target.value)}
            />
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <FieldLabel htmlFor="edit-website">Website URL</FieldLabel>
              <TextField
                id="edit-website"
                type="url"
                value={websiteUrl}
                onChange={(e) => setWebsiteUrl(e.target.value)}
                placeholder="https://yourstartup.com"
              />
              <FieldError message={fieldErrors.websiteUrl?.[0]} />
            </div>
            <div className="space-y-1.5">
              <FieldLabel htmlFor="edit-linkedin">LinkedIn URL</FieldLabel>
              <TextField
                id="edit-linkedin"
                type="url"
                value={linkedinUrl}
                onChange={(e) => setLinkedinUrl(e.target.value)}
                placeholder="https://linkedin.com/in/handle"
              />
              <FieldError message={fieldErrors.linkedinUrl?.[0]} />
            </div>
            <div className="space-y-1.5">
              <FieldLabel htmlFor="edit-github">GitHub URL</FieldLabel>
              <TextField
                id="edit-github"
                type="url"
                value={githubUrl}
                onChange={(e) => setGithubUrl(e.target.value)}
                placeholder="https://github.com/handle"
              />
              <FieldError message={fieldErrors.githubUrl?.[0]} />
            </div>
            <div className="space-y-1.5">
              <FieldLabel htmlFor="edit-x">X / Social URL</FieldLabel>
              <TextField
                id="edit-x"
                type="url"
                value={xUrl}
                onChange={(e) => setXUrl(e.target.value)}
                placeholder="https://x.com/handle"
              />
              <FieldError message={fieldErrors.xUrl?.[0]} />
            </div>
          </div>

          <div className="space-y-2">
            <FieldLabel hint="Up to 10">Industries</FieldLabel>
            <div className="flex flex-wrap gap-2">
              {INDUSTRY_OPTIONS.map((ind) => {
                const active = industries.includes(ind);
                return (
                  <button
                    key={ind}
                    type="button"
                    onClick={() => toggleTag(setIndustries, ind)}
                    className={cn(
                      "inline-flex items-center gap-1 rounded-full border px-3 py-1 text-xs font-medium",
                      active
                        ? "border-accent bg-accent-soft text-accent"
                        : "border-border bg-surface text-ink-muted hover:text-ink"
                    )}
                  >
                    {active ? <Check className="h-3 w-3" /> : null}
                    {ind}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="space-y-2">
            <FieldLabel hint="Up to 10">Open to</FieldLabel>
            <div className="flex flex-wrap gap-2">
              {OPEN_TO_OPTIONS.map((item) => {
                const active = openTo.includes(item);
                return (
                  <button
                    key={item}
                    type="button"
                    onClick={() => toggleTag(setOpenTo, item)}
                    className={cn(
                      "inline-flex items-center gap-1 rounded-full border px-3 py-1 text-xs font-medium",
                      active
                        ? "border-accent bg-accent-soft text-accent"
                        : "border-border bg-surface text-ink-muted hover:text-ink"
                    )}
                  >
                    {active ? <Check className="h-3 w-3" /> : null}
                    {item}
                  </button>
                );
              })}
            </div>
          </div>

          {feedback ? (
            <div
              role={feedback.type === "err" ? "alert" : "status"}
              className={cn(
                "rounded-xl border px-3.5 py-2.5 text-xs font-medium",
                feedback.type === "ok"
                  ? "border-success/30 bg-success/10 text-success"
                  : "border-danger/30 bg-danger/10 text-danger"
              )}
            >
              {feedback.text}
            </div>
          ) : null}

          <div className="flex justify-end">
            <Button type="submit" disabled={saving}>
              {saving ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Saving...
                </>
              ) : (
                "Save changes"
              )}
            </Button>
          </div>
        </form>
      </PanelBody>
    </Panel>
  );
}
