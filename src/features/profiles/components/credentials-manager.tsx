"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import {
  Briefcase,
  GraduationCap,
  Pencil,
  Plus,
  Sparkles,
  ThumbsUp,
  Trash2,
  X,
} from "lucide-react";
import type {
  ProfileEducation,
  ProfileExperience,
  ProfileSkillWithDetail,
  Skill,
} from "@/types/database.types";
import { EMPLOYMENT_LABELS, formatMonthYear } from "@/lib/utils";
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
  PanelTitle,
  PillBadge,
} from "@/components/ui/surface";
import {
  addEducationAction,
  addExperienceAction,
  addSkillAction,
  deleteEducationAction,
  deleteExperienceAction,
  removeSkillAction,
  toggleSkillEndorsementAction,
  updateEducationAction,
  updateExperienceAction,
} from "../actions";
import { EMPLOYMENT_TYPE_VALUES } from "../schemas";

interface CredentialsManagerProps {
  experiences: ProfileExperience[];
  education: ProfileEducation[];
  skills: ProfileSkillWithDetail[];
  suggestedSkills: Skill[];
  endorsedSkillIds: string[];
  isOwnProfile: boolean;
  canEndorse: boolean;
}

export function CredentialsManager({
  experiences,
  education,
  skills,
  suggestedSkills,
  endorsedSkillIds,
  isOwnProfile,
  canEndorse,
}: CredentialsManagerProps) {
  const router = useRouter();
  const [showExpForm, setShowExpForm] = React.useState(false);
  const [editingExpId, setEditingExpId] = React.useState<string | null>(null);
  const [showEduForm, setShowEduForm] = React.useState(false);
  const [editingEduId, setEditingEduId] = React.useState<string | null>(null);
  const [skillInput, setSkillInput] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [expFieldErrors, setExpFieldErrors] = React.useState<
    Record<string, string[] | undefined>
  >({});
  const [eduFieldErrors, setEduFieldErrors] = React.useState<
    Record<string, string[] | undefined>
  >({});

  // Experience form state
  const [expCompany, setExpCompany] = React.useState("");
  const [expTitle, setExpTitle] = React.useState("");
  const [expType, setExpType] =
    React.useState<(typeof EMPLOYMENT_TYPE_VALUES)[number]>("founder");
  const [expLocation, setExpLocation] = React.useState("");
  const [expStart, setExpStart] = React.useState("");
  const [expEnd, setExpEnd] = React.useState("");
  const [expCurrent, setExpCurrent] = React.useState(true);
  const [expDesc, setExpDesc] = React.useState("");

  // Education form state
  const [eduInst, setEduInst] = React.useState("");
  const [eduDegree, setEduDegree] = React.useState("");
  const [eduField, setEduField] = React.useState("");
  const [eduStartYear, setEduStartYear] = React.useState("");
  const [eduEndYear, setEduEndYear] = React.useState("");

  function resetExpForm() {
    setEditingExpId(null);
    setExpCompany("");
    setExpTitle("");
    setExpType("founder");
    setExpLocation("");
    setExpStart("");
    setExpEnd("");
    setExpCurrent(true);
    setExpDesc("");
    setExpFieldErrors({});
    setShowExpForm(false);
  }

  function startEditExperience(exp: ProfileExperience) {
    setEditingExpId(exp.id);
    setExpCompany(exp.company_name);
    setExpTitle(exp.title);
    setExpType(exp.employment_type);
    setExpLocation(exp.location ?? "");
    setExpStart(exp.start_date);
    setExpEnd(exp.end_date ?? "");
    setExpCurrent(exp.is_current);
    setExpDesc(exp.description ?? "");
    setExpFieldErrors({});
    setError(null);
    setShowExpForm(true);
  }

  function resetEduForm() {
    setEditingEduId(null);
    setEduInst("");
    setEduDegree("");
    setEduField("");
    setEduStartYear("");
    setEduEndYear("");
    setEduFieldErrors({});
    setShowEduForm(false);
  }

  function startEditEducation(edu: ProfileEducation) {
    setEditingEduId(edu.id);
    setEduInst(edu.institution);
    setEduDegree(edu.degree ?? "");
    setEduField(edu.field_of_study ?? "");
    setEduStartYear(edu.start_year ? String(edu.start_year) : "");
    setEduEndYear(edu.end_year ? String(edu.end_year) : "");
    setEduFieldErrors({});
    setError(null);
    setShowEduForm(true);
  }

  async function handleSaveExperience(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setExpFieldErrors({});
    const payload = {
      companyName: expCompany,
      title: expTitle,
      employmentType: expType,
      location: expLocation,
      startDate: expStart,
      endDate: expCurrent ? "" : expEnd,
      isCurrent: expCurrent,
      description: expDesc,
    };
    const res = editingExpId
      ? await updateExperienceAction(editingExpId, payload)
      : await addExperienceAction(payload);
    setBusy(false);
    if (!res.ok) {
      setError(res.error);
      setExpFieldErrors(res.fieldErrors ?? {});
      return;
    }
    resetExpForm();
    router.refresh();
  }

  async function handleDeleteExperience(id: string) {
    setBusy(true);
    setError(null);
    const res = await deleteExperienceAction(id);
    setBusy(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    router.refresh();
  }

  async function handleSaveEducation(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setEduFieldErrors({});
    const payload = {
      institution: eduInst,
      degree: eduDegree,
      fieldOfStudy: eduField,
      startYear: eduStartYear ? Number(eduStartYear) : undefined,
      endYear: eduEndYear ? Number(eduEndYear) : undefined,
    };
    const res = editingEduId
      ? await updateEducationAction(editingEduId, payload)
      : await addEducationAction(payload);
    setBusy(false);
    if (!res.ok) {
      setError(res.error);
      setEduFieldErrors(res.fieldErrors ?? {});
      return;
    }
    resetEduForm();
    router.refresh();
  }

  async function handleDeleteEducation(id: string) {
    setBusy(true);
    setError(null);
    const res = await deleteEducationAction(id);
    setBusy(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    router.refresh();
  }

  async function handleAddSkill(name: string) {
    if (!name.trim()) return;
    setBusy(true);
    setError(null);
    const res = await addSkillAction(name);
    setBusy(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    setSkillInput("");
    router.refresh();
  }

  async function handleRemoveSkill(profileSkillId: string) {
    setBusy(true);
    setError(null);
    const res = await removeSkillAction(profileSkillId);
    setBusy(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    router.refresh();
  }

  async function handleToggleEndorse(profileSkillId: string) {
    setBusy(true);
    setError(null);
    const currentlyEndorsed = endorsedSkillIds.includes(profileSkillId);
    const res = await toggleSkillEndorsementAction(
      profileSkillId,
      currentlyEndorsed
    );
    setBusy(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    router.refresh();
  }

  const existingSkillSlugs = new Set(skills.map((s) => s.skill.slug));

  return (
    <div className="space-y-5">
      {error ? (
        <div
          role="alert"
          className="rounded-xl border border-danger/30 bg-danger/10 px-4 py-2.5 text-xs font-medium text-danger"
        >
          {error}
        </div>
      ) : null}

      {/* Venture & Work Experience */}
      <Panel>
        <PanelHeader className="flex-row items-center justify-between">
          <div className="flex items-center gap-2">
            <Briefcase className="h-5 w-5 text-accent" />
            <PanelTitle>Experience &amp; Ventures</PanelTitle>
          </div>
          {isOwnProfile ? (
            <Button
              type="button"
              tone="outline"
              size="sm"
              onClick={() => {
                if (showExpForm) {
                  resetExpForm();
                } else {
                  setShowExpForm(true);
                }
              }}
            >
              <Plus className="h-3.5 w-3.5" />
              {showExpForm ? "Cancel" : "Add role"}
            </Button>
          ) : null}
        </PanelHeader>
        <PanelBody className="space-y-4">
          {showExpForm ? (
            <form
              onSubmit={handleSaveExperience}
              className="space-y-3 rounded-xl border border-border bg-surface p-4"
              noValidate
            >
              <p className="text-xs font-semibold uppercase tracking-wider text-ink-subtle">
                {editingExpId ? "Edit experience" : "New experience"}
              </p>
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1">
                  <FieldLabel htmlFor="exp-title">Role / Title</FieldLabel>
                  <TextField
                    id="exp-title"
                    value={expTitle}
                    onChange={(e) => setExpTitle(e.target.value)}
                    placeholder="Co-Founder & CTO"
                    required
                  />
                  <FieldError message={expFieldErrors.title?.[0]} />
                </div>
                <div className="space-y-1">
                  <FieldLabel htmlFor="exp-company">Company / Startup</FieldLabel>
                  <TextField
                    id="exp-company"
                    value={expCompany}
                    onChange={(e) => setExpCompany(e.target.value)}
                    placeholder="Acme Labs"
                    required
                  />
                  <FieldError message={expFieldErrors.companyName?.[0]} />
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-3">
                <div className="space-y-1">
                  <FieldLabel htmlFor="exp-type">Type</FieldLabel>
                  <SelectField
                    id="exp-type"
                    value={expType}
                    onChange={(e) =>
                      setExpType(
                        e.target.value as (typeof EMPLOYMENT_TYPE_VALUES)[number]
                      )
                    }
                  >
                    {EMPLOYMENT_TYPE_VALUES.map((type) => (
                      <option key={type} value={type}>
                        {EMPLOYMENT_LABELS[type]}
                      </option>
                    ))}
                  </SelectField>
                  <FieldError message={expFieldErrors.employmentType?.[0]} />
                </div>
                <div className="space-y-1">
                  <FieldLabel htmlFor="exp-start">Start date</FieldLabel>
                  <TextField
                    id="exp-start"
                    type="date"
                    value={expStart}
                    onChange={(e) => setExpStart(e.target.value)}
                    required
                  />
                  <FieldError message={expFieldErrors.startDate?.[0]} />
                </div>
                <div className="space-y-1">
                  <FieldLabel htmlFor="exp-end">End date</FieldLabel>
                  <TextField
                    id="exp-end"
                    type="date"
                    value={expEnd}
                    onChange={(e) => setExpEnd(e.target.value)}
                    disabled={expCurrent}
                  />
                  <FieldError message={expFieldErrors.endDate?.[0]} />
                </div>
              </div>

              <label className="flex items-center gap-2 text-xs text-ink-muted">
                <input
                  type="checkbox"
                  checked={expCurrent}
                  onChange={(e) => setExpCurrent(e.target.checked)}
                  className="h-4 w-4 rounded border-border-strong accent-accent"
                />
                I currently hold this role
              </label>

              <div className="space-y-1">
                <FieldLabel htmlFor="exp-loc">Location (optional)</FieldLabel>
                <TextField
                  id="exp-loc"
                  value={expLocation}
                  onChange={(e) => setExpLocation(e.target.value)}
                  placeholder="New York, NY · Hybrid"
                />
                <FieldError message={expFieldErrors.location?.[0]} />
              </div>

              <div className="space-y-1">
                <FieldLabel htmlFor="exp-desc">Impact &amp; milestones</FieldLabel>
                <TextAreaField
                  id="exp-desc"
                  value={expDesc}
                  onChange={(e) => setExpDesc(e.target.value)}
                  placeholder="Key outcomes, traction milestones, or engineering highlights..."
                />
                <FieldError message={expFieldErrors.description?.[0]} />
              </div>

              <div className="flex justify-end gap-2">
                <Button
                  type="button"
                  tone="ghost"
                  size="sm"
                  onClick={resetExpForm}
                >
                  Cancel
                </Button>
                <Button type="submit" size="sm" disabled={busy}>
                  {editingExpId ? "Update experience" : "Save experience"}
                </Button>
              </div>
            </form>
          ) : null}

          {experiences.length === 0 ? (
            <p className="text-sm text-ink-muted">
              No venture or career entries listed yet.
            </p>
          ) : (
            <ol className="space-y-4">
              {experiences.map((exp) => (
                <li
                  key={exp.id}
                  className="flex items-start justify-between gap-3 border-b border-border pb-4 last:border-b-0 last:pb-0"
                >
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-sm font-semibold text-ink">
                        {exp.title}
                      </h3>
                      <PillBadge>
                        {EMPLOYMENT_LABELS[exp.employment_type] ?? exp.employment_type}
                      </PillBadge>
                    </div>
                    <p className="text-sm text-ink-muted">{exp.company_name}</p>
                    <p className="text-xs text-ink-subtle">
                      {formatMonthYear(exp.start_date)} –{" "}
                      {exp.is_current ? "Present" : formatMonthYear(exp.end_date)}
                      {exp.location ? ` · ${exp.location}` : ""}
                    </p>
                    {exp.description ? (
                      <p className="pt-1 text-sm leading-relaxed text-ink-muted">
                        {exp.description}
                      </p>
                    ) : null}
                  </div>
                  {isOwnProfile ? (
                    <div className="flex items-center gap-1">
                      <Button
                        type="button"
                        tone="ghost"
                        size="icon"
                        aria-label={`Edit ${exp.title}`}
                        onClick={() => startEditExperience(exp)}
                        disabled={busy}
                      >
                        <Pencil className="h-4 w-4 text-ink-subtle hover:text-accent" />
                      </Button>
                      <Button
                        type="button"
                        tone="ghost"
                        size="icon"
                        aria-label={`Remove ${exp.title}`}
                        onClick={() => handleDeleteExperience(exp.id)}
                        disabled={busy}
                      >
                        <Trash2 className="h-4 w-4 text-ink-subtle hover:text-danger" />
                      </Button>
                    </div>
                  ) : null}
                </li>
              ))}
            </ol>
          )}
        </PanelBody>
      </Panel>

      {/* Education */}
      <Panel>
        <PanelHeader className="flex-row items-center justify-between">
          <div className="flex items-center gap-2">
            <GraduationCap className="h-5 w-5 text-accent" />
            <PanelTitle>Education</PanelTitle>
          </div>
          {isOwnProfile ? (
            <Button
              type="button"
              tone="outline"
              size="sm"
              onClick={() => {
                if (showEduForm) {
                  resetEduForm();
                } else {
                  setShowEduForm(true);
                }
              }}
            >
              <Plus className="h-3.5 w-3.5" />
              {showEduForm ? "Cancel" : "Add education"}
            </Button>
          ) : null}
        </PanelHeader>
        <PanelBody className="space-y-4">
          {showEduForm ? (
            <form
              onSubmit={handleSaveEducation}
              className="space-y-3 rounded-xl border border-border bg-surface p-4"
              noValidate
            >
              <p className="text-xs font-semibold uppercase tracking-wider text-ink-subtle">
                {editingEduId ? "Edit education" : "New education"}
              </p>
              <div className="space-y-1">
                <FieldLabel htmlFor="edu-inst">Institution</FieldLabel>
                <TextField
                  id="edu-inst"
                  value={eduInst}
                  onChange={(e) => setEduInst(e.target.value)}
                  placeholder="Stanford University"
                  required
                />
                <FieldError message={eduFieldErrors.institution?.[0]} />
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1">
                  <FieldLabel htmlFor="edu-deg">Degree</FieldLabel>
                  <TextField
                    id="edu-deg"
                    value={eduDegree}
                    onChange={(e) => setEduDegree(e.target.value)}
                    placeholder="B.S."
                  />
                  <FieldError message={eduFieldErrors.degree?.[0]} />
                </div>
                <div className="space-y-1">
                  <FieldLabel htmlFor="edu-field">Field of study</FieldLabel>
                  <TextField
                    id="edu-field"
                    value={eduField}
                    onChange={(e) => setEduField(e.target.value)}
                    placeholder="Computer Science"
                  />
                  <FieldError message={eduFieldErrors.fieldOfStudy?.[0]} />
                </div>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1">
                  <FieldLabel htmlFor="edu-start">Start year</FieldLabel>
                  <TextField
                    id="edu-start"
                    type="number"
                    min={1950}
                    max={2100}
                    value={eduStartYear}
                    onChange={(e) => setEduStartYear(e.target.value)}
                    placeholder="2018"
                  />
                  <FieldError message={eduFieldErrors.startYear?.[0]} />
                </div>
                <div className="space-y-1">
                  <FieldLabel htmlFor="edu-end">Graduation year</FieldLabel>
                  <TextField
                    id="edu-end"
                    type="number"
                    min={1950}
                    max={2110}
                    value={eduEndYear}
                    onChange={(e) => setEduEndYear(e.target.value)}
                    placeholder="2022"
                  />
                  <FieldError message={eduFieldErrors.endYear?.[0]} />
                </div>
              </div>
              <div className="flex justify-end gap-2">
                <Button
                  type="button"
                  tone="ghost"
                  size="sm"
                  onClick={resetEduForm}
                >
                  Cancel
                </Button>
                <Button type="submit" size="sm" disabled={busy}>
                  {editingEduId ? "Update education" : "Save education"}
                </Button>
              </div>
            </form>
          ) : null}

          {education.length === 0 ? (
            <p className="text-sm text-ink-muted">No education listed yet.</p>
          ) : (
            <ol className="space-y-3">
              {education.map((edu) => (
                <li
                  key={edu.id}
                  className="flex items-start justify-between gap-3 border-b border-border pb-3 last:border-b-0 last:pb-0"
                >
                  <div>
                    <h3 className="text-sm font-semibold text-ink">
                      {edu.institution}
                    </h3>
                    {edu.degree || edu.field_of_study ? (
                      <p className="text-sm text-ink-muted">
                        {[edu.degree, edu.field_of_study]
                          .filter(Boolean)
                          .join(", ")}
                      </p>
                    ) : null}
                    {edu.start_year || edu.end_year ? (
                      <p className="text-xs text-ink-subtle">
                        {edu.start_year ?? ""}
                        {edu.start_year && edu.end_year ? " – " : ""}
                        {edu.end_year ?? ""}
                      </p>
                    ) : null}
                  </div>
                  {isOwnProfile ? (
                    <div className="flex items-center gap-1">
                      <Button
                        type="button"
                        tone="ghost"
                        size="icon"
                        aria-label={`Edit ${edu.institution}`}
                        onClick={() => startEditEducation(edu)}
                        disabled={busy}
                      >
                        <Pencil className="h-4 w-4 text-ink-subtle hover:text-accent" />
                      </Button>
                      <Button
                        type="button"
                        tone="ghost"
                        size="icon"
                        aria-label={`Remove ${edu.institution}`}
                        onClick={() => handleDeleteEducation(edu.id)}
                        disabled={busy}
                      >
                        <Trash2 className="h-4 w-4 text-ink-subtle hover:text-danger" />
                      </Button>
                    </div>
                  ) : null}
                </li>
              ))}
            </ol>
          )}
        </PanelBody>
      </Panel>

      {/* Skills & Endorsements */}
      <Panel>
        <PanelHeader>
          <div className="flex items-center gap-2">
            <Sparkles className="h-5 w-5 text-accent" />
            <PanelTitle>Skills &amp; Endorsements</PanelTitle>
          </div>
        </PanelHeader>
        <PanelBody className="space-y-4">
          {isOwnProfile ? (
            <div className="space-y-2.5">
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void handleAddSkill(skillInput);
                }}
                className="flex gap-2"
              >
                <TextField
                  value={skillInput}
                  onChange={(e) => setSkillInput(e.target.value)}
                  placeholder="Add a skill (e.g., Go-To-Market, Distributed Systems)"
                />
                <Button
                  type="submit"
                  size="md"
                  disabled={busy || !skillInput.trim()}
                >
                  Add
                </Button>
              </form>
              {suggestedSkills.length > 0 ? (
                <div className="flex flex-wrap gap-1.5">
                  {suggestedSkills
                    .filter((s) => !existingSkillSlugs.has(s.slug))
                    .slice(0, 8)
                    .map((s) => (
                      <button
                        key={s.id}
                        type="button"
                        disabled={busy}
                        onClick={() => handleAddSkill(s.name)}
                        className="rounded-full border border-dashed border-border-strong px-2.5 py-1 text-xs text-ink-muted hover:border-accent hover:text-accent"
                      >
                        + {s.name}
                      </button>
                    ))}
                </div>
              ) : null}
            </div>
          ) : null}

          {skills.length === 0 ? (
            <p className="text-sm text-ink-muted">No skills added yet.</p>
          ) : (
            <div className="flex flex-wrap gap-2">
              {skills.map((item) => {
                const endorsed = endorsedSkillIds.includes(item.id);
                return (
                  <div
                    key={item.id}
                    className="inline-flex items-center gap-2 rounded-full border border-border bg-surface px-3 py-1.5 text-xs font-medium text-ink"
                  >
                    <span>{item.skill.name}</span>
                    <span className="rounded-full bg-surface-subtle px-1.5 py-0.5 font-mono text-[11px] text-ink-muted">
                      {item.endorsements_count}
                    </span>
                    {canEndorse && !isOwnProfile ? (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleToggleEndorse(item.id)}
                        aria-label={`${endorsed ? "Remove endorsement for" : "Endorse"} ${item.skill.name}`}
                        className={
                          endorsed
                            ? "text-accent"
                            : "text-ink-subtle hover:text-accent"
                        }
                      >
                        <ThumbsUp className="h-3.5 w-3.5" />
                      </button>
                    ) : null}
                    {isOwnProfile ? (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleRemoveSkill(item.id)}
                        aria-label={`Remove ${item.skill.name}`}
                        className="text-ink-subtle hover:text-danger"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    ) : null}
                  </div>
                );
              })}
            </div>
          )}
        </PanelBody>
      </Panel>
    </div>
  );
}
