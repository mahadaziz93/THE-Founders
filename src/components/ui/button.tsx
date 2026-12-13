import * as React from "react";
import { Slot } from "@radix-ui/react-slot";
import { cn } from "@/lib/utils";

export type ButtonTone = "primary" | "secondary" | "outline" | "ghost" | "danger";
export type ButtonSize = "sm" | "md" | "lg" | "icon";

const TONE_STYLES: Record<ButtonTone, string> = {
  primary:
    "bg-accent text-accent-foreground shadow-sm hover:bg-accent/90 active:scale-[0.99]",
  secondary:
    "bg-surface-subtle text-ink border border-border hover:bg-border/60",
  outline:
    "border border-border-strong bg-surface-elevated text-ink hover:bg-surface-subtle",
  ghost: "text-ink-muted hover:bg-surface-subtle hover:text-ink",
  danger: "bg-danger text-white hover:bg-danger/90",
};

const SIZE_STYLES: Record<ButtonSize, string> = {
  sm: "h-8 px-3 text-xs",
  md: "h-10 px-4 text-sm",
  lg: "h-11 px-6 text-sm",
  icon: "h-9 w-9 p-0",
};

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  tone?: ButtonTone;
  size?: ButtonSize;
  asChild?: boolean;
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  (
    { className, tone = "primary", size = "md", asChild = false, ...rest },
    ref
  ) => {
    const Element = asChild ? Slot : "button";
    return (
      <Element
        ref={ref}
        className={cn(
          "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-xl font-medium transition-all focus-ring disabled:pointer-events-none disabled:opacity-50",
          TONE_STYLES[tone],
          SIZE_STYLES[size],
          className
        )}
        {...rest}
      />
    );
  }
);
Button.displayName = "Button";
