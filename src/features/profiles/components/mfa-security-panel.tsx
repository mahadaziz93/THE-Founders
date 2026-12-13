"use client";

import * as React from "react";
import { KeyRound, Loader2, ShieldAlert, ShieldCheck } from "lucide-react";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import { updatePasswordAction } from "@/features/auth/actions";
import { resetPasswordSchema } from "@/features/auth/schemas";
import { Button } from "@/components/ui/button";
import { FieldError, FieldLabel, TextField } from "@/components/ui/fields";
import {
  Panel,
  PanelBody,
  PanelHeader,
  PanelSubtitle,
  PanelTitle,
  PillBadge,
} from "@/components/ui/surface";

interface EnrolledFactor {
  id: string;
  friendly_name?: string;
  status: string;
}

export function MfaSecurityPanel({
  supabaseReady,
}: {
  supabaseReady: boolean;
}) {
  const [factors, setFactors] = React.useState<EnrolledFactor[]>([]);
  const [loadingFactors, setLoadingFactors] = React.useState(supabaseReady);
  const [enrolling, setEnrolling] = React.useState(false);
  const [pendingEnrollment, setPendingEnrollment] = React.useState<{
    factorId: string;
    qrCode: string;
    secret: string;
  } | null>(null);
  const [totpCode, setTotpCode] = React.useState("");
  const [mfaFeedback, setMfaFeedback] = React.useState<string | null>(null);

  // Password change state
  const [newPassword, setNewPassword] = React.useState("");
  const [confirmPassword, setConfirmPassword] = React.useState("");
  const [pwSaving, setPwSaving] = React.useState(false);
  const [pwError, setPwError] = React.useState<string | null>(null);
  const [pwSuccess, setPwSuccess] = React.useState<string | null>(null);
  const [pwFieldErrors, setPwFieldErrors] = React.useState<
    Record<string, string[] | undefined>
  >({});

  const loadFactors = React.useCallback(async () => {
    if (!supabaseReady) return;
    setLoadingFactors(true);
    try {
      const supabase = createSupabaseBrowserClient();
      const { data, error } = await supabase.auth.mfa.listFactors();
      if (!error && data) {
        setFactors(
          (data.totp ?? []).map((f) => ({
            id: f.id,
            friendly_name: f.friendly_name,
            status: f.status,
          }))
        );
      }
    } catch {
      // ignore if local env not connected
    } finally {
      setLoadingFactors(false);
    }
  }, [supabaseReady]);

  React.useEffect(() => {
    void loadFactors();
  }, [loadFactors]);

  async function startMfaEnrollment() {
    setEnrolling(true);
    setMfaFeedback(null);
    try {
      const supabase = createSupabaseBrowserClient();
      const { data, error } = await supabase.auth.mfa.enroll({
        factorType: "totp",
        friendlyName: "Authenticator App",
      });
      if (error || !data) {
        setMfaFeedback(error?.message ?? "Unable to begin MFA setup.");
      } else {
        setPendingEnrollment({
          factorId: data.id,
          qrCode: data.totp.qr_code,
          secret: data.totp.secret,
        });
      }
    } finally {
      setEnrolling(false);
    }
  }

  async function verifyEnrollment(e: React.FormEvent) {
    e.preventDefault();
    if (!pendingEnrollment) return;
    setEnrolling(true);
    setMfaFeedback(null);
    try {
      const supabase = createSupabaseBrowserClient();
      const { error } = await supabase.auth.mfa.challengeAndVerify({
        factorId: pendingEnrollment.factorId,
        code: totpCode.trim(),
      });
      if (error) {
        setMfaFeedback(error.message);
      } else {
        setPendingEnrollment(null);
        setTotpCode("");
        setMfaFeedback("Two-factor authentication is now enabled.");
        await loadFactors();
      }
    } finally {
      setEnrolling(false);
    }
  }

  async function disableFactor(factorId: string) {
    setEnrolling(true);
    setMfaFeedback(null);
    try {
      const supabase = createSupabaseBrowserClient();
      const { error } = await supabase.auth.mfa.unenroll({ factorId });
      if (error) {
        setMfaFeedback(error.message);
      } else {
        setMfaFeedback("Authenticator factor removed.");
        await loadFactors();
      }
    } finally {
      setEnrolling(false);
    }
  }

  async function handlePasswordUpdate(e: React.FormEvent) {
    e.preventDefault();
    setPwError(null);
    setPwSuccess(null);
    setPwFieldErrors({});

    const parsed = resetPasswordSchema.safeParse({
      password: newPassword,
      confirmPassword,
    });
    if (!parsed.success) {
      setPwError("Please review your new password requirements.");
      setPwFieldErrors(parsed.error.flatten().fieldErrors);
      return;
    }

    setPwSaving(true);
    try {
      const result = await updatePasswordAction({
        password: newPassword,
        confirmPassword,
      });
      if (!result.ok) {
        setPwError(result.error);
        setPwFieldErrors(result.fieldErrors ?? {});
      } else {
        setNewPassword("");
        setConfirmPassword("");
        setPwSuccess(result.message ?? "Password updated successfully.");
      }
    } finally {
      setPwSaving(false);
    }
  }

  const verifiedFactors = factors.filter((f) => f.status === "verified");

  return (
    <div className="space-y-5">
      {/* TOTP MFA */}
      <Panel>
        <PanelHeader className="flex-row items-center justify-between gap-2">
          <div>
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-5 w-5 text-accent" />
              <PanelTitle>Two-Factor Authentication (TOTP MFA)</PanelTitle>
            </div>
            <PanelSubtitle>
              Protect your founder account and investor rooms with an authenticator app.
            </PanelSubtitle>
          </div>
          <PillBadge tone={verifiedFactors.length > 0 ? "success" : "warning"}>
            {verifiedFactors.length > 0 ? "Enabled" : "Not enabled"}
          </PillBadge>
        </PanelHeader>
        <PanelBody className="space-y-4">
          {!supabaseReady ? (
            <p className="text-sm text-ink-muted">
              Connect your Supabase project in <code className="font-mono">.env.local</code>{" "}
              to manage live MFA factors.
            </p>
          ) : loadingFactors ? (
            <p className="flex items-center gap-2 text-sm text-ink-muted">
              <Loader2 className="h-4 w-4 animate-spin" />
              Loading authentication factors...
            </p>
          ) : (
            <>
              {verifiedFactors.length > 0 ? (
                <ul className="space-y-2">
                  {verifiedFactors.map((factor) => (
                    <li
                      key={factor.id}
                      className="flex items-center justify-between rounded-xl border border-border bg-surface px-4 py-3 text-sm"
                    >
                      <div>
                        <p className="font-medium text-ink">
                          {factor.friendly_name || "Authenticator App"}
                        </p>
                        <p className="text-xs text-ink-subtle">Status: Verified</p>
                      </div>
                      <Button
                        type="button"
                        tone="outline"
                        size="sm"
                        disabled={enrolling}
                        onClick={() => disableFactor(factor.id)}
                      >
                        Remove
                      </Button>
                    </li>
                  ))}
                </ul>
              ) : null}

              {pendingEnrollment ? (
                <form
                  onSubmit={verifyEnrollment}
                  className="space-y-4 rounded-xl border border-border bg-surface p-4"
                >
                  <p className="text-sm font-medium text-ink">
                    Scan this QR code with Google Authenticator, 1Password, or Authy:
                  </p>
                  <div className="flex flex-col items-start gap-4 sm:flex-row sm:items-center">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={pendingEnrollment.qrCode}
                      alt="TOTP MFA setup QR code"
                      className="h-40 w-40 rounded-xl border border-border bg-white p-2"
                    />
                    <div className="space-y-2 text-xs text-ink-muted">
                      <p>Or enter the setup key manually:</p>
                      <code className="block break-all rounded-lg bg-surface-elevated px-3 py-2 font-mono text-ink">
                        {pendingEnrollment.secret}
                      </code>
                    </div>
                  </div>
                  <div className="max-w-xs space-y-1.5">
                    <FieldLabel htmlFor="mfa-code">6-digit verification code</FieldLabel>
                    <TextField
                      id="mfa-code"
                      inputMode="numeric"
                      maxLength={6}
                      placeholder="123456"
                      value={totpCode}
                      onChange={(e) => setTotpCode(e.target.value)}
                      required
                    />
                  </div>
                  <div className="flex items-center gap-2">
                    <Button type="submit" size="sm" disabled={enrolling}>
                      Verify &amp; activate MFA
                    </Button>
                    <Button
                      type="button"
                      tone="ghost"
                      size="sm"
                      onClick={() => setPendingEnrollment(null)}
                    >
                      Cancel
                    </Button>
                  </div>
                </form>
              ) : verifiedFactors.length === 0 ? (
                <Button
                  type="button"
                  onClick={startMfaEnrollment}
                  disabled={enrolling}
                >
                  {enrolling ? "Preparing QR..." : "Enable Authenticator App"}
                </Button>
              ) : null}

              {mfaFeedback ? (
                <p className="flex items-center gap-1.5 text-xs font-medium text-accent">
                  <ShieldAlert className="h-4 w-4" />
                  {mfaFeedback}
                </p>
              ) : null}
            </>
          )}
        </PanelBody>
      </Panel>

      {/* Password Update */}
      <Panel>
        <PanelHeader>
          <div className="flex items-center gap-2">
            <KeyRound className="h-5 w-5 text-accent" />
            <PanelTitle>Update Password</PanelTitle>
          </div>
        </PanelHeader>
        <PanelBody>
          <form
            onSubmit={handlePasswordUpdate}
            className="max-w-md space-y-4"
            noValidate
          >
            <div className="space-y-1.5">
              <FieldLabel
                htmlFor="sec-new-pw"
                hint="8+ chars, upper, lower & digit"
              >
                New password
              </FieldLabel>
              <TextField
                id="sec-new-pw"
                type="password"
                autoComplete="new-password"
                placeholder="Create a strong new password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                disabled={!supabaseReady}
                required
              />
              <FieldError message={pwFieldErrors.password?.[0]} />
            </div>
            <div className="space-y-1.5">
              <FieldLabel htmlFor="sec-confirm-pw">
                Confirm new password
              </FieldLabel>
              <TextField
                id="sec-confirm-pw"
                type="password"
                autoComplete="new-password"
                placeholder="Re-enter your new password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                disabled={!supabaseReady}
                required
              />
              <FieldError message={pwFieldErrors.confirmPassword?.[0]} />
            </div>
            {pwError ? (
              <p role="alert" className="text-xs font-medium text-danger">
                {pwError}
              </p>
            ) : null}
            {pwSuccess ? (
              <p role="status" className="text-xs font-medium text-success">
                {pwSuccess}
              </p>
            ) : null}
            <Button type="submit" disabled={!supabaseReady || pwSaving}>
              {pwSaving ? "Updating..." : "Update password"}
            </Button>
          </form>
        </PanelBody>
      </Panel>
    </div>
  );
}
