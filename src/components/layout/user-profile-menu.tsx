"use client";

import * as React from "react";
import Link from "next/link";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import {
  Bookmark,
  ChevronUp,
  Lock,
  LogOut,
  Moon,
  Shield,
  Sun,
  User as UserIcon,
  UserCog,
} from "lucide-react";
import { UserAvatar } from "@/components/ui/avatar";
import { useTheme } from "@/components/layout/theme-provider";
import { ROLE_LABELS } from "@/lib/utils";
import type { ShellUserSummary } from "./app-shell";

interface UserProfileMenuProps {
  user: ShellUserSummary;
  signOutAction?: () => Promise<void>;
  compact?: boolean;
}

export function UserProfileMenu({
  user,
  signOutAction,
  compact = false,
}: UserProfileMenuProps) {
  const { theme, toggleTheme } = useTheme();
  const profileHref = `/u/${user.username}`;

  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>
        {compact ? (
          <button
            type="button"
            aria-label="Open profile menu"
            className="inline-flex items-center justify-center rounded-full focus-ring"
          >
            <UserAvatar
              src={user.avatarUrl}
              name={user.fullName || user.username}
              size="sm"
            />
          </button>
        ) : (
          <button
            type="button"
            aria-label="Open account menu"
            className="flex w-full items-center justify-center gap-3 rounded-xl p-2 text-left transition-colors hover:bg-surface-subtle focus-ring lg:justify-between"
          >
            <span className="flex min-w-0 items-center gap-3">
              <UserAvatar
                src={user.avatarUrl}
                name={user.fullName || user.username}
                size="md"
              />
              <span className="hidden min-w-0 flex-1 lg:block">
                <span className="block truncate text-sm font-semibold text-ink">
                  {user.fullName || user.username}
                </span>
                <span className="block truncate text-xs text-ink-muted">
                  @{user.username} · {ROLE_LABELS[user.primaryRole] ?? "Founder"}
                </span>
              </span>
            </span>
            <ChevronUp className="hidden h-4 w-4 shrink-0 text-ink-subtle lg:block" />
          </button>
        )}
      </DropdownMenu.Trigger>

      <DropdownMenu.Portal>
        <DropdownMenu.Content
          sideOffset={8}
          align="end"
          className="z-50 min-w-[228px] rounded-2xl border border-border bg-surface-elevated p-1.5 shadow-soft"
        >
          <div className="border-b border-border px-3 py-2">
            <p className="truncate text-sm font-semibold text-ink">
              {user.fullName || `@${user.username}`}
            </p>
            <p className="truncate text-xs text-ink-muted">@{user.username}</p>
          </div>

          <div className="py-1">
            <DropdownMenu.Item asChild>
              <Link
                href={profileHref}
                className="flex cursor-pointer items-center gap-2.5 rounded-xl px-3 py-2 text-xs font-medium text-ink outline-none hover:bg-surface-subtle focus:bg-surface-subtle"
              >
                <UserIcon className="h-4 w-4 text-ink-muted" />
                View public profile
              </Link>
            </DropdownMenu.Item>
            <DropdownMenu.Item asChild>
              <Link
                href="/saved"
                className="flex cursor-pointer items-center gap-2.5 rounded-xl px-3 py-2 text-xs font-medium text-ink outline-none hover:bg-surface-subtle focus:bg-surface-subtle"
              >
                <Bookmark className="h-4 w-4 text-ink-muted" />
                Saved posts
              </Link>
            </DropdownMenu.Item>
            <DropdownMenu.Item asChild>
              <Link
                href="/settings"
                className="flex cursor-pointer items-center gap-2.5 rounded-xl px-3 py-2 text-xs font-medium text-ink outline-none hover:bg-surface-subtle focus:bg-surface-subtle"
              >
                <UserCog className="h-4 w-4 text-ink-muted" />
                Edit profile
              </Link>
            </DropdownMenu.Item>
            <DropdownMenu.Item asChild>
              <Link
                href="/settings/privacy"
                className="flex cursor-pointer items-center gap-2.5 rounded-xl px-3 py-2 text-xs font-medium text-ink outline-none hover:bg-surface-subtle focus:bg-surface-subtle"
              >
                <Shield className="h-4 w-4 text-ink-muted" />
                Privacy &amp; visibility
              </Link>
            </DropdownMenu.Item>
            <DropdownMenu.Item asChild>
              <Link
                href="/settings/security"
                className="flex cursor-pointer items-center gap-2.5 rounded-xl px-3 py-2 text-xs font-medium text-ink outline-none hover:bg-surface-subtle focus:bg-surface-subtle"
              >
                <Lock className="h-4 w-4 text-ink-muted" />
                Security &amp; MFA
              </Link>
            </DropdownMenu.Item>
          </div>

          <DropdownMenu.Separator className="my-1 h-px bg-border" />

          <DropdownMenu.Item
            onSelect={(e) => {
              e.preventDefault();
              toggleTheme();
            }}
            className="flex cursor-pointer items-center gap-2.5 rounded-xl px-3 py-2 text-xs font-medium text-ink outline-none hover:bg-surface-subtle focus:bg-surface-subtle"
          >
            {theme === "dark" ? (
              <Sun className="h-4 w-4 text-ink-muted" />
            ) : (
              <Moon className="h-4 w-4 text-ink-muted" />
            )}
            Switch to {theme === "dark" ? "light" : "dark"} theme
          </DropdownMenu.Item>

          {signOutAction ? (
            <>
              <DropdownMenu.Separator className="my-1 h-px bg-border" />
              <form action={signOutAction}>
                <button
                  type="submit"
                  className="flex w-full cursor-pointer items-center gap-2.5 rounded-xl px-3 py-2 text-left text-xs font-medium text-danger outline-none hover:bg-danger/10 focus:bg-danger/10"
                >
                  <LogOut className="h-4 w-4" />
                  Sign out
                </button>
              </form>
            </>
          ) : null}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
