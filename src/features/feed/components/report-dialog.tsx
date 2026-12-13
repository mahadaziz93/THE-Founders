"use client";

import * as React from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { CheckCircle2, Flag, Loader2, X } from "lucide-react";
import type { ReportReasonEnum } from "@/types/database.types";
import { Button } from "@/components/ui/button";
import {
  FieldError,
  FieldLabel,
  SelectField,
  TextAreaField,
} from "@/components/ui/fields";
import { reportContentAction } from "../actions";
import { REPORT_REASON_VALUES } from "../schemas";
import { REPORT_REASON_LABELS } from "../types";

interface ReportDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  targetType: "post" | "comment";
  targetId: string;
}

export function ReportDialog({
  open,
  onOpenChange,
  targetType,
  targetId,
}: ReportDialogProps) {
  const [reason, setReason] = React.useState<ReportReasonEnum>("spam");
  const [details, setDetails] = React.useState("");
  const [submitting, setSubmitting] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = React.useState<
    Record<string, string[] | undefined>
  >({});
  const [submittedMessage, setSubmittedMessage] = React.useState<string | null>(
    null
  );

  React.useEffect(() => {
    if (!open) {
      setReason("spam");
      setDetails("");
      setError(null);
      setFieldErrors({});
      setSubmittedMessage(null);
    }
  }, [open]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    setFieldErrors({});

    try {
      const res = await reportContentAction({
        targetType,
        targetId,
        reason,
        details,
      });

      if (!res.ok) {
        setError(res.error);
        setFieldErrors(res.fieldErrors ?? {});
        return;
      }

      setSubmittedMessage(
        res.message ??
          "Thank you. Your report has been submitted for safety review."
      );
    } catch {
      setError("Network error while submitting report. Please try again.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs" />
        <Dialog.Content className="fixed left-1/2 top-1/2 z-50 w-[calc(100%-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 rounded-2xl border border-border bg-surface-elevated p-5 shadow-soft outline-none sm:p-6">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-2">
              <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-danger/10 text-danger">
                <Flag className="h-4 w-4" />
              </span>
              <div>
                <Dialog.Title className="font-display text-base font-semibold text-ink">
                  Report {targetType === "post" ? "post" : "comment"}
                </Dialog.Title>
                <Dialog.Description className="text-xs text-ink-muted">
                  Reports are confidential and reviewed by our trust &amp; safety
                  team.
                </Dialog.Description>
              </div>
            </div>
            <Dialog.Close asChild>
              <button
                type="button"
                aria-label="Close report dialog"
                className="rounded-lg p-1 text-ink-subtle hover:bg-surface-subtle hover:text-ink focus-ring"
              >
                <X className="h-4 w-4" />
              </button>
            </Dialog.Close>
          </div>

          {submittedMessage ? (
            <div className="mt-5 space-y-4">
              <div
                role="status"
                className="flex items-start gap-2.5 rounded-xl border border-success/30 bg-success/10 p-3.5 text-xs font-medium text-success"
              >
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{submittedMessage}</span>
              </div>
              <div className="flex justify-end">
                <Button
                  type="button"
                  size="sm"
                  onClick={() => onOpenChange(false)}
                >
                  Done
                </Button>
              </div>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="mt-5 space-y-4" noValidate>
              <div className="space-y-1.5">
                <FieldLabel htmlFor="report-reason">Reason</FieldLabel>
                <SelectField
                  id="report-reason"
                  value={reason}
                  onChange={(e) => setReason(e.target.value as ReportReasonEnum)}
                >
                  {REPORT_REASON_VALUES.map((val) => (
                    <option key={val} value={val}>
                      {REPORT_REASON_LABELS[val]}
                    </option>
                  ))}
                </SelectField>
                <FieldError message={fieldErrors.reason?.[0]} />
              </div>

              <div className="space-y-1.5">
                <FieldLabel
                  htmlFor="report-details"
                  hint={`${details.length}/1000`}
                >
                  Additional context (optional)
                </FieldLabel>
                <TextAreaField
                  id="report-details"
                  maxLength={1000}
                  value={details}
                  onChange={(e) => setDetails(e.target.value)}
                  placeholder="Share specific details that help our team review this content..."
                  className="min-h-[88px]"
                />
                <FieldError message={fieldErrors.details?.[0]} />
              </div>

              {error ? (
                <p role="alert" className="text-xs font-medium text-danger">
                  {error}
                </p>
              ) : null}

              <div className="flex items-center justify-end gap-2 pt-1">
                <Button
                  type="button"
                  tone="ghost"
                  size="sm"
                  onClick={() => onOpenChange(false)}
                >
                  Cancel
                </Button>
                <Button
                  type="submit"
                  tone="danger"
                  size="sm"
                  disabled={submitting}
                >
                  {submitting ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      Submitting...
                    </>
                  ) : (
                    "Submit report"
                  )}
                </Button>
              </div>
            </form>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
