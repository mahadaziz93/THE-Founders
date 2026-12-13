"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import {
  ArrowLeft,
  ArrowRight,
  Camera,
  Check,
  Loader2,
  Plus,
  Sparkles,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { UserAvatar } from "@/components/ui/avatar";
import {
  FieldError,
  FieldLabel,
  SelectField,
  TextAreaField,
  TextField,
} from "@/components/ui/fields";
import { Panel, PanelBody, PillBadge } from "@/components/ui/surface";
import {
  cn,
  INDUSTRY_OPTIONS,
  normalizeUsername,
  OPEN_TO_OPTIONS,
  ROLE_LABELS,
} from "@/lib/utils";
import type { UserRoleEnum } from "@/types/database.types";
import { uploadProfileImageAction } from "@/features/profiles/actions";
import {
  checkUsernameAvailabilityAction,
  completeOnboardingAction,
} from "../actions";
import { USER_ROLE_VALUES, USERNAME_REGEX } from "../schemas";

const DEFAULT_SKILL_SUGGESTIONS = [
  "Product Strategy",
  "Go-To-Market",
  "Fundraising",
  "B2B Enterprise Sales",
  "Full-Stack Engineering",
  "AI & ML Systems",
  "Product Design (UI/UX)",
  "Growth Marketing",
  "Financial Modeling",
  "Executive Recruiting",
  "Angel Investing",
  "Developer Relations",
];

interface OnboardingWizardProps {
  initialFullName: string;
  initialUsername: string;
  initialAvatarUrl?: string | null;
  suggestedSkills?: string[];
}

export function OnboardingWizard({
  initialFullName,
  initialUsername,
  initialAvatarUrl = null,
  suggestedSkills = [],
}: OnboardingWizardProps) {
  const router = useRouter();
  const [step, setStep] = React.useState<1 | 2 | 3 | 4>(1);
  const [avatarUrl, setAvatarUrl] = React.useState<string | null>(
    initialAvatarUrl
  );
  const [uploadingAvatar, setUploadingAvatar] = React.useState(false);
  const [avatarError, setAvatarError] = React.useState<string | null>(null);
  const avatarInputRef = React.useRef<HTMLInputElement>(null);

  const [username, setUsername] = React.useState(initialUsername);
  const [usernameStatus, setUsernameStatus] = React.useState<
    "idle" | "checking" | "available" | "taken" | "invalid"
  >("idle");
  const [fullName, setFullName] = React.useState(initialFullName);
  const [primaryRole, setPrimaryRole] = React.useState<UserRoleEnum>("founder");
  const [headline, setHeadline] = React.useState("");
  const [location, setLocation] = React.useState("");
  const [bio, setBio] = React.useState("");
  const [selectedSkills, setSelectedSkills] = React.useState<string[]>([]);
  const [customSkill, setCustomSkill] = React.useState("");
  const [industries, setIndustries] = React.useState<string[]>([]);
  const [openTo, setOpenTo] = React.useState<string[]>([]);

  const [submitting, setSubmitting] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = React.useState<
    Record<string, string[] | undefined>
  >({});

  const skillCatalog = React.useMemo(() => {
    const merged = new Set([
      ...suggestedSkills,
      ...DEFAULT_SKILL_SUGGESTIONS,
    ]);
    return Array.from(merged).slice(0, 16);
  }, [suggestedSkills]);

  React.useEffect(() => {
    const cleaned = normalizeUsername(username);
    if (!USERNAME_REGEX.test(cleaned)) {
      setUsernameStatus(cleaned.length > 0 ? "invalid" : "idle");
      return;
    }

    setUsernameStatus("checking");
    const timer = window.setTimeout(async () => {
      const res = await checkUsernameAvailabilityAction(cleaned);
      if (res.ok) {
        setUsernameStatus(res.data.available ? "available" : "taken");
      } else {
        setUsernameStatus("idle");
      }
    }, 350);

    return () => window.clearTimeout(timer);
  }, [username]);

  function toggleListItem(
    setList: React.Dispatch<React.SetStateAction<string[]>>,
    value: string,
    max: number
  ) {
    setList((prev) =>
      prev.includes(value)
        ? prev.filter((item) => item !== value)
        : prev.length < max
          ? [...prev, value]
          : prev
    );
  }

  function addCustomSkill() {
    const trimmed = customSkill.trim();
    if (trimmed.length < 2 || selectedSkills.length >= 15) return;
    if (
      !selectedSkills.some(
        (existing) => existing.toLowerCase() === trimmed.toLowerCase()
      )
    ) {
      setSelectedSkills((prev) => [...prev, trimmed]);
    }
    setCustomSkill("");
  }

  async function handleAvatarUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;

    setUploadingAvatar(true);
    setAvatarError(null);
    const formData = new FormData();
    formData.append("kind", "avatar");
    formData.append("file", file);

    const res = await uploadProfileImageAction(formData);
    setUploadingAvatar(false);

    if (!res.ok) {
      setAvatarError(res.error);
      return;
    }
    setAvatarUrl(res.data.url);
  }

  async function handleFinish(event: React.FormEvent) {
    event.preventDefault();
    setSubmitting(true);
    setError(null);
    setFieldErrors({});

    const result = await completeOnboardingAction({
      username: normalizeUsername(username),
      fullName,
      primaryRole,
      headline,
      location,
      bio,
      skills: selectedSkills,
      industries,
      openTo,
    });

    if (!result.ok) {
      setError(result.error);
      setFieldErrors(result.fieldErrors ?? {});
      if (result.fieldErrors?.username || result.fieldErrors?.fullName) {
        setStep(1);
      } else if (result.fieldErrors?.headline) {
        setStep(2);
      }
      setSubmitting(false);
      return;
    }

    router.push("/feed");
    router.refresh();
  }

  const STEP_TITLES: Record<1 | 2 | 3 | 4, string> = {
    1: "Welcome to The Home of Founders",
    2: "Tell founders what you build",
    3: "Highlight your core skills",
    4: "Select industries & goals",
  };

  return (
    <Panel className="mx-auto w-full max-w-2xl">
      <PanelBody className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-accent-soft text-accent">
              <Sparkles className="h-5 w-5" />
            </span>
            <div>
              <h1 className="font-display text-xl font-bold text-ink">
                {STEP_TITLES[step]}
              </h1>
              <p className="text-xs text-ink-muted">
                Step {step} of 4 · Build a high-signal founder identity
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1.5" aria-label={`Step ${step} of 4`}>
            {[1, 2, 3, 4].map((idx) => (
              <span
                key={idx}
                className={cn(
                  "h-2 w-7 rounded-full transition-colors",
                  idx <= step ? "bg-accent" : "bg-surface-subtle"
                )}
              />
            ))}
          </div>
        </div>

        <form onSubmit={handleFinish} className="space-y-5">
          {step === 1 ? (
            <div className="space-y-5">
              {/* Optional Profile Photo Upload */}
              <div className="flex flex-wrap items-center gap-4 rounded-xl border border-border bg-surface p-4">
                <UserAvatar
                  src={avatarUrl}
                  name={fullName || username || "Founder"}
                  size="lg"
                />
                <div className="min-w-0 flex-1 space-y-1">
                  <p className="text-sm font-medium text-ink">
                    Profile photo (optional)
                  </p>
                  <p className="text-xs text-ink-muted">
                    JPEG, PNG, or WebP up to 5 MB. Helps founders recognize you
                    in requests and search.
                  </p>
                  {avatarError ? (
                    <p role="alert" className="text-xs font-medium text-danger">
                      {avatarError}
                    </p>
                  ) : null}
                </div>
                <input
                  ref={avatarInputRef}
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  className="hidden"
                  onChange={handleAvatarUpload}
                />
                <Button
                  type="button"
                  tone="outline"
                  size="sm"
                  disabled={uploadingAvatar}
                  onClick={() => avatarInputRef.current?.click()}
                >
                  {uploadingAvatar ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Camera className="h-3.5 w-3.5" />
                  )}
                  <span>{uploadingAvatar ? "Uploading..." : "Upload photo"}</span>
                </Button>
              </div>

              <div className="space-y-1.5">
                <FieldLabel htmlFor="ob-fullname">Full name</FieldLabel>
                <TextField
                  id="ob-fullname"
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="Alex Rivera"
                  required
                />
                <FieldError message={fieldErrors.fullName?.[0]} />
              </div>

              <div className="space-y-1.5">
                <FieldLabel
                  htmlFor="ob-username"
                  hint="Lowercase letters, numbers & underscores"
                >
                  Handle (@username)
                </FieldLabel>
                <div className="relative">
                  <span className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-sm text-ink-subtle">
                    @
                  </span>
                  <TextField
                    id="ob-username"
                    value={username}
                    onChange={(e) =>
                      setUsername(normalizeUsername(e.target.value))
                    }
                    className="pl-8"
                    placeholder="alex_rivera"
                    required
                  />
                </div>
                <div className="flex items-center justify-between text-xs">
                  <FieldError message={fieldErrors.username?.[0]} />
                  {usernameStatus === "checking" ? (
                    <span className="text-ink-subtle">Checking handle...</span>
                  ) : null}
                  {usernameStatus === "available" ? (
                    <span className="font-medium text-success">
                      @{username} is available
                    </span>
                  ) : null}
                  {usernameStatus === "taken" ? (
                    <span className="font-medium text-danger">
                      @{username} is already taken
                    </span>
                  ) : null}
                  {usernameStatus === "invalid" ? (
                    <span className="text-warning">
                      Use 3–30 lowercase letters, numbers, or underscores.
                    </span>
                  ) : null}
                </div>
              </div>

              <div className="space-y-1.5">
                <FieldLabel htmlFor="ob-role">Professional role</FieldLabel>
                <SelectField
                  id="ob-role"
                  value={primaryRole}
                  onChange={(e) =>
                    setPrimaryRole(e.target.value as UserRoleEnum)
                  }
                >
                  {USER_ROLE_VALUES.map((role) => (
                    <option key={role} value={role}>
                      {ROLE_LABELS[role]}
                    </option>
                  ))}
                </SelectField>
              </div>
            </div>
          ) : null}

          {step === 2 ? (
            <div className="space-y-4">
              <div className="space-y-1.5">
                <FieldLabel
                  htmlFor="ob-headline"
                  hint={`${headline.length}/160`}
                >
                  Professional headline
                </FieldLabel>
                <TextField
                  id="ob-headline"
                  maxLength={160}
                  value={headline}
                  onChange={(e) => setHeadline(e.target.value)}
                  placeholder="Co-Founder & CEO building AI infrastructure for FinTech"
                  required
                />
                <FieldError message={fieldErrors.headline?.[0]} />
              </div>

              <div className="space-y-1.5">
                <FieldLabel htmlFor="ob-location">Location</FieldLabel>
                <TextField
                  id="ob-location"
                  value={location}
                  onChange={(e) => setLocation(e.target.value)}
                  placeholder="San Francisco, CA · Remote"
                />
              </div>

              <div className="space-y-1.5">
                <FieldLabel htmlFor="ob-bio" hint={`${bio.length}/1500`}>
                  Short bio
                </FieldLabel>
                <TextAreaField
                  id="ob-bio"
                  maxLength={1500}
                  value={bio}
                  onChange={(e) => setBio(e.target.value)}
                  placeholder="Share what you are building, past ventures, or domains where you love collaborating..."
                />
              </div>
            </div>
          ) : null}

          {step === 3 ? (
            <div className="space-y-4">
              <div className="space-y-2">
                <FieldLabel
                  htmlFor="ob-skill-input"
                  hint={`${selectedSkills.length}/15 selected`}
                >
                  Skills &amp; areas of expertise
                </FieldLabel>
                <div className="flex gap-2">
                  <TextField
                    id="ob-skill-input"
                    value={customSkill}
                    onChange={(e) => setCustomSkill(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        addCustomSkill();
                      }
                    }}
                    placeholder="Add a custom skill (e.g., Enterprise Security)"
                  />
                  <Button
                    type="button"
                    tone="secondary"
                    onClick={addCustomSkill}
                    disabled={customSkill.trim().length < 2}
                  >
                    <Plus className="h-4 w-4" />
                    Add
                  </Button>
                </div>
              </div>

              {selectedSkills.length > 0 ? (
                <div className="flex flex-wrap gap-1.5 rounded-xl border border-border bg-surface p-3">
                  {selectedSkills.map((skill) => (
                    <span
                      key={skill}
                      className="inline-flex items-center gap-1.5 rounded-full border border-accent/30 bg-accent-soft px-3 py-1 text-xs font-medium text-accent"
                    >
                      {skill}
                      <button
                        type="button"
                        onClick={() =>
                          setSelectedSkills((prev) =>
                            prev.filter((item) => item !== skill)
                          )
                        }
                        aria-label={`Remove ${skill}`}
                        className="hover:text-danger"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </span>
                  ))}
                </div>
              ) : null}

              <div className="space-y-2">
                <p className="text-xs font-medium text-ink-muted">
                  Popular founder &amp; operator skills
                </p>
                <div className="flex flex-wrap gap-2">
                  {skillCatalog.map((skill) => {
                    const active = selectedSkills.includes(skill);
                    return (
                      <button
                        key={skill}
                        type="button"
                        onClick={() =>
                          toggleListItem(setSelectedSkills, skill, 15)
                        }
                        className={cn(
                          "inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium transition-colors focus-ring",
                          active
                            ? "border-accent bg-accent-soft text-accent"
                            : "border-border bg-surface text-ink-muted hover:text-ink"
                        )}
                      >
                        {active ? <Check className="h-3.5 w-3.5" /> : null}
                        {skill}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          ) : null}

          {step === 4 ? (
            <div className="space-y-5">
              <div className="space-y-2.5">
                <FieldLabel hint="Choose up to 10">
                  Industries &amp; verticals
                </FieldLabel>
                <div className="flex flex-wrap gap-2">
                  {INDUSTRY_OPTIONS.map((industry) => {
                    const selected = industries.includes(industry);
                    return (
                      <button
                        key={industry}
                        type="button"
                        onClick={() =>
                          toggleListItem(setIndustries, industry, 10)
                        }
                        className={cn(
                          "inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium transition-colors focus-ring",
                          selected
                            ? "border-accent bg-accent-soft text-accent"
                            : "border-border bg-surface text-ink-muted hover:text-ink"
                        )}
                      >
                        {selected ? <Check className="h-3.5 w-3.5" /> : null}
                        {industry}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="space-y-2.5">
                <FieldLabel hint="Signal your interests to other founders">
                  Currently open to
                </FieldLabel>
                <div className="flex flex-wrap gap-2">
                  {OPEN_TO_OPTIONS.map((intent) => {
                    const selected = openTo.includes(intent);
                    return (
                      <button
                        key={intent}
                        type="button"
                        onClick={() => toggleListItem(setOpenTo, intent, 10)}
                        className={cn(
                          "inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium transition-colors focus-ring",
                          selected
                            ? "border-accent bg-accent-soft text-accent"
                            : "border-border bg-surface text-ink-muted hover:text-ink"
                        )}
                      >
                        {selected ? <Check className="h-3.5 w-3.5" /> : null}
                        {intent}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="rounded-xl border border-border bg-surface p-4 text-xs text-ink-muted">
                <div className="flex items-center gap-2">
                  <PillBadge tone="accent">Privacy First</PillBadge>
                  <span>
                    Adjust visibility (Public, Connections only, or Private)
                    anytime in Settings.
                  </span>
                </div>
              </div>
            </div>
          ) : null}

          {error ? (
            <div
              role="alert"
              className="rounded-xl border border-danger/30 bg-danger/10 px-3.5 py-2.5 text-xs font-medium text-danger"
            >
              {error}
            </div>
          ) : null}

          <div className="flex items-center justify-between gap-3 border-t border-border pt-4">
            {step > 1 ? (
              <Button
                type="button"
                tone="outline"
                onClick={() =>
                  setStep((s) => (s > 1 ? ((s - 1) as 1 | 2 | 3 | 4) : s))
                }
              >
                <ArrowLeft className="h-4 w-4" />
                Back
              </Button>
            ) : (
              <div />
            )}

            {step < 4 ? (
              <Button
                type="button"
                onClick={() => {
                  if (
                    step === 1 &&
                    (!fullName.trim() ||
                      usernameStatus === "taken" ||
                      usernameStatus === "invalid")
                  ) {
                    setError("Enter your name and an available handle first.");
                    return;
                  }
                  if (step === 2 && headline.trim().length < 4) {
                    setError(
                      "Add a concise professional headline (at least 4 characters)."
                    );
                    return;
                  }
                  setError(null);
                  setStep((s) => ((s + 1) as 1 | 2 | 3 | 4));
                }}
              >
                Continue
                <ArrowRight className="h-4 w-4" />
              </Button>
            ) : (
              <Button type="submit" disabled={submitting}>
                {submitting ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Launching workspace...
                  </>
                ) : (
                  "Complete onboarding"
                )}
              </Button>
            )}
          </div>
        </form>
      </PanelBody>
    </Panel>
  );
}
