"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Globe, Loader2, Lock, Save, Send } from "lucide-react";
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
} from "@/components/ui/surface";
import type {
  PitchDeckAccessEnum,
  PitchVisibilityEnum,
  StartupStageEnum,
} from "@/types/database.types";
import { createPitchAction, updatePitchAction } from "../actions";
import {
  COMMON_PITCH_INDUSTRIES,
  composePitchDescription,
  parsePitchDescription,
  STAGE_LABELS,
} from "../format";
import {
  createPitchSchema,
  STARTUP_STAGES,
  updatePitchSchema,
} from "../schemas";
import type { PitchDetail } from "../types";

interface PitchFormProps {
  mode: "create" | "edit";
  initialPitch?: PitchDetail;
}

function parseOptionalInt(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const num = Number(trimmed.replace(/,/g, ""));
  return Number.isInteger(num) ? num : Number.NaN;
}

export function PitchForm({ mode, initialPitch }: PitchFormProps) {
  const router = useRouter();
  const initialNarrative = React.useMemo(
    () =>
      initialPitch
        ? parsePitchDescription(initialPitch.description)
        : { problem: "", solution: "", businessDetails: "" },
    [initialPitch]
  );

  const [startupName, setStartupName] = React.useState(
    initialPitch?.startupName ?? ""
  );
  const [tagline, setTagline] = React.useState(initialPitch?.tagline ?? "");
  const [industry, setIndustry] = React.useState(initialPitch?.industry ?? "");
  const [stage, setStage] = React.useState<StartupStageEnum>(
    initialPitch?.stage ?? "mvp"
  );
  const [location, setLocation] = React.useState(initialPitch?.location ?? "");
  const [websiteUrl, setWebsiteUrl] = React.useState(
    initialPitch?.websiteUrl ?? ""
  );

  const [problem, setProblem] = React.useState(initialNarrative.problem);
  const [solution, setSolution] = React.useState(initialNarrative.solution);
  const [businessDetails, setBusinessDetails] = React.useState(
    initialNarrative.businessDetails
  );

  const [fundingSeeking, setFundingSeeking] = React.useState(
    initialPitch?.fundingSeeking ?? true
  );
  const [fundingMin, setFundingMin] = React.useState(
    initialPitch?.fundingAmountMinUsd !== null &&
      initialPitch?.fundingAmountMinUsd !== undefined
      ? String(initialPitch.fundingAmountMinUsd)
      : ""
  );
  const [fundingMax, setFundingMax] = React.useState(
    initialPitch?.fundingAmountMaxUsd !== null &&
      initialPitch?.fundingAmountMaxUsd !== undefined
      ? String(initialPitch.fundingAmountMaxUsd)
      : ""
  );
  const [fundingCurrency, setFundingCurrency] = React.useState(
    initialPitch?.fundingCurrency ?? "USD"
  );
  const [fundingRoundLabel, setFundingRoundLabel] = React.useState(
    initialPitch?.fundingRoundLabel ?? ""
  );
  const [useOfFunds, setUseOfFunds] = React.useState(
    initialPitch?.useOfFunds ?? ""
  );
  const [tractionSummary, setTractionSummary] = React.useState(
    initialPitch?.tractionSummary ?? ""
  );

  const [visibility, setVisibility] = React.useState<PitchVisibilityEnum>(
    initialPitch?.visibility ?? "public"
  );
  const [deckAccessMode, setDeckAccessMode] =
    React.useState<PitchDeckAccessEnum>(
      initialPitch?.deckAccessMode ?? "request_only"
    );

  const [isDirty, setIsDirty] = React.useState(false);
  const [submitting, setSubmitting] = React.useState<
    "draft" | "active" | "save" | null
  >(null);
  const [formError, setFormError] = React.useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = React.useState<
    Record<string, string[] | undefined>
  >({});
  const [successMessage, setSuccessMessage] = React.useState<string | null>(
    null
  );

  const submitLockRef = React.useRef(false);

  // Warn before unloading tab when form has unsaved edits
  React.useEffect(() => {
    if (!isDirty) return;
    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => window.removeEventListener("beforeunload", handleBeforeUnload);
  }, [isDirty]);

  function markDirty() {
    if (!isDirty) setIsDirty(true);
    if (successMessage) setSuccessMessage(null);
  }

  function handleVisibilityChange(next: PitchVisibilityEnum) {
    markDirty();
    setVisibility(next);
    if (next === "private") {
      setDeckAccessMode("request_only");
    }
  }

  async function submitPitch(intent: "draft" | "active" | "save") {
    if (submitLockRef.current) return;
    setFormError(null);
    setFieldErrors({});
    setSuccessMessage(null);

    const parsedMin = fundingSeeking ? parseOptionalInt(fundingMin) : null;
    const parsedMax = fundingSeeking ? parseOptionalInt(fundingMax) : null;

    if (
      (parsedMin !== null && Number.isNaN(parsedMin)) ||
      (parsedMax !== null && Number.isNaN(parsedMax))
    ) {
      setFieldErrors({
        fundingAmountMinUsd:
          parsedMin !== null && Number.isNaN(parsedMin)
            ? ["Enter a whole dollar amount."]
            : undefined,
        fundingAmountMaxUsd:
          parsedMax !== null && Number.isNaN(parsedMax)
            ? ["Enter a whole dollar amount."]
            : undefined,
      });
      setFormError("Please enter valid whole-number funding amounts.");
      return;
    }

    const combinedDescription = composePitchDescription({
      problem,
      solution,
      businessDetails,
    });
    const effectiveDeckAccessMode: PitchDeckAccessEnum =
      visibility === "private" ? "request_only" : deckAccessMode;

    const basePayload = {
      startupName,
      tagline,
      description: combinedDescription,
      industry,
      stage,
      location: location || null,
      websiteUrl: websiteUrl || null,
      fundingSeeking,
      fundingAmountMinUsd: parsedMin,
      fundingAmountMaxUsd: parsedMax,
      fundingCurrency: fundingCurrency.trim().toUpperCase() || "USD",
      fundingRoundLabel: fundingRoundLabel || null,
      useOfFunds: useOfFunds || null,
      tractionSummary: tractionSummary || null,
      visibility,
      deckAccessMode: effectiveDeckAccessMode,
    };

    if (mode === "create") {
      const targetStatus = intent === "active" ? "active" : "draft";
      const validation = createPitchSchema.safeParse({
        ...basePayload,
        status: targetStatus,
      });
      if (!validation.success) {
        setFieldErrors(validation.error.flatten().fieldErrors);
        setFormError("Please fix the highlighted fields before continuing.");
        return;
      }

      submitLockRef.current = true;
      setSubmitting(intent);
      try {
        const res = await createPitchAction({
          ...basePayload,
          status: targetStatus,
        });
        if (!res.ok) {
          setFormError(res.error);
          if (res.fieldErrors) setFieldErrors(res.fieldErrors);
          return;
        }
        setIsDirty(false);
        router.push(`/pitches/${res.data.pitchId}`);
        router.refresh();
      } finally {
        submitLockRef.current = false;
        setSubmitting(null);
      }
      return;
    }

    if (!initialPitch) return;

    const editPayload = {
      pitchId: initialPitch.id,
      ...basePayload,
    };
    const validation = updatePitchSchema.safeParse(editPayload);
    if (!validation.success) {
      setFieldErrors(validation.error.flatten().fieldErrors);
      setFormError("Please fix the highlighted fields before saving.");
      return;
    }

    submitLockRef.current = true;
    setSubmitting("save");
    try {
      const res = await updatePitchAction(editPayload);
      if (!res.ok) {
        setFormError(res.error);
        if (res.fieldErrors) setFieldErrors(res.fieldErrors);
        return;
      }
      setIsDirty(false);
      setSuccessMessage("Pitch changes saved.");
      router.refresh();
    } finally {
      submitLockRef.current = false;
      setSubmitting(null);
    }
  }

  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        void submitPitch(mode === "create" ? "draft" : "save");
      }}
      className="space-y-6"
    >
      {formError ? (
        <div
          role="alert"
          className="rounded-xl border border-danger/30 bg-danger/10 px-4 py-3 text-sm font-medium text-danger"
        >
          {formError}
        </div>
      ) : null}

      {successMessage ? (
        <div
          role="status"
          className="rounded-xl border border-success/30 bg-success/10 px-4 py-3 text-sm font-medium text-success"
        >
          {successMessage}
        </div>
      ) : null}

      {/* Section 1: Startup Overview */}
      <Panel>
        <PanelHeader>
          <PanelTitle>1. Startup Overview</PanelTitle>
          <PanelSubtitle>
            Core venture identity shown on Pitch Vault discovery cards and
            headers.
          </PanelSubtitle>
        </PanelHeader>
        <PanelBody className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5 sm:col-span-2">
            <FieldLabel htmlFor="pitch-startup-name" hint="2–120 chars">
              Startup / pitch title *
            </FieldLabel>
            <TextField
              id="pitch-startup-name"
              value={startupName}
              onChange={(e) => {
                markDirty();
                setStartupName(e.target.value);
              }}
              placeholder="e.g. NovaGrid Energy"
              maxLength={120}
              required
            />
            <FieldError message={fieldErrors.startupName?.[0]} />
          </div>

          <div className="space-y-1.5 sm:col-span-2">
            <FieldLabel htmlFor="pitch-tagline" hint="5–180 chars">
              Short summary / tagline *
            </FieldLabel>
            <TextField
              id="pitch-tagline"
              value={tagline}
              onChange={(e) => {
                markDirty();
                setTagline(e.target.value);
              }}
              placeholder="One-line value proposition for investors and partners"
              maxLength={180}
              required
            />
            <FieldError message={fieldErrors.tagline?.[0]} />
          </div>

          <div className="space-y-1.5">
            <FieldLabel htmlFor="pitch-industry" hint="2–80 chars">
              Industry *
            </FieldLabel>
            <TextField
              id="pitch-industry"
              list="pitch-industry-suggestions"
              value={industry}
              onChange={(e) => {
                markDirty();
                setIndustry(e.target.value);
              }}
              placeholder="e.g. Climate Tech, FinTech, AI"
              maxLength={80}
              required
            />
            <datalist id="pitch-industry-suggestions">
              {COMMON_PITCH_INDUSTRIES.map((item) => (
                <option key={item} value={item} />
              ))}
            </datalist>
            <FieldError message={fieldErrors.industry?.[0]} />
          </div>

          <div className="space-y-1.5">
            <FieldLabel htmlFor="pitch-stage">Business stage *</FieldLabel>
            <SelectField
              id="pitch-stage"
              value={stage}
              onChange={(e) => {
                markDirty();
                setStage(e.target.value as StartupStageEnum);
              }}
            >
              {STARTUP_STAGES.map((item) => (
                <option key={item} value={item}>
                  {STAGE_LABELS[item]}
                </option>
              ))}
            </SelectField>
            <FieldError message={fieldErrors.stage?.[0]} />
          </div>

          <div className="space-y-1.5">
            <FieldLabel htmlFor="pitch-location" hint="Optional">
              Location
            </FieldLabel>
            <TextField
              id="pitch-location"
              value={location}
              onChange={(e) => {
                markDirty();
                setLocation(e.target.value);
              }}
              placeholder="e.g. San Francisco, CA or Remote"
              maxLength={100}
            />
            <FieldError message={fieldErrors.location?.[0]} />
          </div>

          <div className="space-y-1.5">
            <FieldLabel htmlFor="pitch-website" hint="https:// optional">
              Website URL
            </FieldLabel>
            <TextField
              id="pitch-website"
              type="url"
              value={websiteUrl}
              onChange={(e) => {
                markDirty();
                setWebsiteUrl(e.target.value);
              }}
              placeholder="https://yourstartup.com"
              maxLength={250}
            />
            <FieldError message={fieldErrors.websiteUrl?.[0]} />
          </div>
        </PanelBody>
      </Panel>

      {/* Section 2: Problem, Solution & Product Narrative */}
      <Panel>
        <PanelHeader>
          <PanelTitle>2. Problem, Solution &amp; Business Model</PanelTitle>
          <PanelSubtitle>
            Give founders and investors clear context (combined pitch narrative
            must be 20–5,000 characters).
          </PanelSubtitle>
        </PanelHeader>
        <PanelBody className="space-y-4">
          <div className="space-y-1.5">
            <FieldLabel htmlFor="pitch-problem" hint="Recommended">
              Problem
            </FieldLabel>
            <TextAreaField
              id="pitch-problem"
              value={problem}
              onChange={(e) => {
                markDirty();
                setProblem(e.target.value);
              }}
              placeholder="What urgent market pain point are you solving, and who feels it most?"
              className="min-h-[88px]"
            />
          </div>

          <div className="space-y-1.5">
            <FieldLabel htmlFor="pitch-solution" hint="Recommended">
              Solution
            </FieldLabel>
            <TextAreaField
              id="pitch-solution"
              value={solution}
              onChange={(e) => {
                markDirty();
                setSolution(e.target.value);
              }}
              placeholder="How does your product solve this differently and better than existing alternatives?"
              className="min-h-[88px]"
            />
          </div>

          <div className="space-y-1.5">
            <FieldLabel htmlFor="pitch-business-details" hint="Required narrative">
              Product &amp; business description *
            </FieldLabel>
            <TextAreaField
              id="pitch-business-details"
              value={businessDetails}
              onChange={(e) => {
                markDirty();
                setBusinessDetails(e.target.value);
              }}
              placeholder="Describe your product architecture, revenue model, customer segment, and go-to-market strategy."
              className="min-h-[128px]"
            />
            <FieldError message={fieldErrors.description?.[0]} />
          </div>

          <div className="space-y-1.5">
            <FieldLabel htmlFor="pitch-traction" hint="Optional · up to 1,500 chars">
              Traction &amp; key milestones
            </FieldLabel>
            <TextAreaField
              id="pitch-traction"
              value={tractionSummary}
              onChange={(e) => {
                markDirty();
                setTractionSummary(e.target.value);
              }}
              placeholder="Revenue, active pilots, customer growth, retention, or notable partnerships."
              maxLength={1500}
              className="min-h-[84px]"
            />
            <FieldError message={fieldErrors.tractionSummary?.[0]} />
          </div>
        </PanelBody>
      </Panel>

      {/* Section 3: Funding Requirements */}
      <Panel>
        <PanelHeader>
          <PanelTitle>3. Funding Requirements</PanelTitle>
          <PanelSubtitle>
            Share whether you are raising capital and how funds will accelerate
            milestones.
          </PanelSubtitle>
        </PanelHeader>
        <PanelBody className="space-y-4">
          <label className="flex cursor-pointer items-center gap-2.5 text-sm font-medium text-ink">
            <input
              type="checkbox"
              checked={fundingSeeking}
              onChange={(e) => {
                markDirty();
                setFundingSeeking(e.target.checked);
              }}
              className="h-4 w-4 rounded border-border-strong accent-accent"
            />
            Currently seeking funding
          </label>

          {fundingSeeking ? (
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <FieldLabel htmlFor="pitch-funding-min" hint="Whole number">
                  Target minimum ({fundingCurrency || "USD"})
                </FieldLabel>
                <TextField
                  id="pitch-funding-min"
                  inputMode="numeric"
                  value={fundingMin}
                  onChange={(e) => {
                    markDirty();
                    setFundingMin(e.target.value);
                  }}
                  placeholder="e.g. 500000"
                />
                <FieldError message={fieldErrors.fundingAmountMinUsd?.[0]} />
              </div>

              <div className="space-y-1.5">
                <FieldLabel htmlFor="pitch-funding-max" hint="Whole number">
                  Target maximum ({fundingCurrency || "USD"})
                </FieldLabel>
                <TextField
                  id="pitch-funding-max"
                  inputMode="numeric"
                  value={fundingMax}
                  onChange={(e) => {
                    markDirty();
                    setFundingMax(e.target.value);
                  }}
                  placeholder="e.g. 1500000"
                />
                <FieldError message={fieldErrors.fundingAmountMaxUsd?.[0]} />
              </div>

              <div className="space-y-1.5">
                <FieldLabel htmlFor="pitch-round-label" hint="Optional · up to 60 chars">
                  Round label
                </FieldLabel>
                <TextField
                  id="pitch-round-label"
                  value={fundingRoundLabel}
                  onChange={(e) => {
                    markDirty();
                    setFundingRoundLabel(e.target.value);
                  }}
                  placeholder="e.g. Pre-Seed SAFE, Seed Round"
                  maxLength={60}
                />
                <FieldError message={fieldErrors.fundingRoundLabel?.[0]} />
              </div>

              <div className="space-y-1.5">
                <FieldLabel htmlFor="pitch-currency" hint="3-letter ISO">
                  Currency
                </FieldLabel>
                <TextField
                  id="pitch-currency"
                  value={fundingCurrency}
                  onChange={(e) => {
                    markDirty();
                    setFundingCurrency(e.target.value.toUpperCase());
                  }}
                  placeholder="USD"
                  maxLength={3}
                />
                <FieldError message={fieldErrors.fundingCurrency?.[0]} />
              </div>

              <div className="space-y-1.5 sm:col-span-2">
                <FieldLabel
                  htmlFor="pitch-use-of-funds"
                  hint="Optional · up to 1,500 chars"
                >
                  Funding purpose / use of funds
                </FieldLabel>
                <TextAreaField
                  id="pitch-use-of-funds"
                  value={useOfFunds}
                  onChange={(e) => {
                    markDirty();
                    setUseOfFunds(e.target.value);
                  }}
                  placeholder="Breakdown of engineering, go-to-market, or milestone allocation."
                  maxLength={1500}
                  className="min-h-[84px]"
                />
                <FieldError message={fieldErrors.useOfFunds?.[0]} />
              </div>
            </div>
          ) : null}
        </PanelBody>
      </Panel>

      {/* Section 4: Visibility & Deck Access */}
      <Panel>
        <PanelHeader>
          <PanelTitle>4. Visibility &amp; Deck Access</PanelTitle>
          <PanelSubtitle>
            Control who can discover your pitch and download confidential pitch
            decks.
          </PanelSubtitle>
        </PanelHeader>
        <PanelBody className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-2">
            <FieldLabel>Pitch visibility</FieldLabel>
            <div className="grid gap-2">
              <button
                type="button"
                onClick={() => handleVisibilityChange("public")}
                className={`flex items-start gap-3 rounded-xl border p-3.5 text-left transition-colors focus-ring ${
                  visibility === "public"
                    ? "border-accent bg-accent-soft/50"
                    : "border-border bg-surface-elevated hover:bg-surface-subtle"
                }`}
              >
                <Globe className="mt-0.5 h-4 w-4 shrink-0 text-accent" />
                <div>
                  <p className="text-sm font-semibold text-ink">
                    Public (Authenticated Vault)
                  </p>
                  <p className="text-xs text-ink-muted">
                    Discoverable by eligible signed-in members when active.
                  </p>
                </div>
              </button>

              <button
                type="button"
                onClick={() => handleVisibilityChange("private")}
                className={`flex items-start gap-3 rounded-xl border p-3.5 text-left transition-colors focus-ring ${
                  visibility === "private"
                    ? "border-accent bg-accent-soft/50"
                    : "border-border bg-surface-elevated hover:bg-surface-subtle"
                }`}
              >
                <Lock className="mt-0.5 h-4 w-4 shrink-0 text-accent" />
                <div>
                  <p className="text-sm font-semibold text-ink">
                    Private (Invite-Only)
                  </p>
                  <p className="text-xs text-ink-muted">
                    Hidden from discovery. Visible only to you and members you
                    explicitly grant access to.
                  </p>
                </div>
              </button>
            </div>
          </div>

          <div className="space-y-2">
            <FieldLabel htmlFor="pitch-deck-access">
              Pitch deck access mode
            </FieldLabel>
            <SelectField
              id="pitch-deck-access"
              value={visibility === "private" ? "request_only" : deckAccessMode}
              disabled={visibility === "private"}
              onChange={(e) => {
                markDirty();
                setDeckAccessMode(e.target.value as PitchDeckAccessEnum);
              }}
            >
              <option value="request_only">
                Approval required (Recommended)
              </option>
              <option value="open">
                Open to eligible signed-in viewers
              </option>
            </SelectField>
            <p className="text-xs text-ink-muted">
              {visibility === "private"
                ? "Private pitches always require explicit founder access approval for deck downloads."
                : "With approval required, viewers can read your overview and request time-limited deck access."}
            </p>
            <FieldError message={fieldErrors.deckAccessMode?.[0]} />
          </div>
        </PanelBody>
      </Panel>

      {/* Form Actions */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border bg-surface-elevated p-4 shadow-card">
        <div className="text-xs text-ink-muted">
          {mode === "create"
            ? "You can attach private pitch deck PDFs and visuals right after saving."
            : isDirty
              ? "You have unsaved changes."
              : "All changes saved."}
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <Button asChild tone="ghost" size="md">
            <Link
              href={
                mode === "edit" && initialPitch
                  ? `/pitches/${initialPitch.id}`
                  : "/pitches/mine"
              }
            >
              Cancel
            </Link>
          </Button>

          {mode === "create" ? (
            <>
              <Button
                type="submit"
                tone="outline"
                disabled={submitting !== null}
              >
                {submitting === "draft" ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Save className="h-4 w-4" />
                )}
                Save Draft
              </Button>
              <Button
                type="button"
                disabled={submitting !== null}
                onClick={() => void submitPitch("active")}
              >
                {submitting === "active" ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Send className="h-4 w-4" />
                )}
                Publish Pitch
              </Button>
            </>
          ) : (
            <Button type="submit" disabled={submitting !== null}>
              {submitting === "save" ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Save className="h-4 w-4" />
              )}
              Save Changes
            </Button>
          )}
        </div>
      </div>
    </form>
  );
}
