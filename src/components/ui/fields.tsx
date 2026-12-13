import * as React from "react";
import { cn } from "@/lib/utils";

const baseInputClasses =
  "w-full rounded-xl border border-border-strong bg-surface-elevated px-3.5 text-sm text-ink placeholder:text-ink-subtle transition-colors focus-ring disabled:cursor-not-allowed disabled:opacity-50";

export const TextField = React.forwardRef<
  HTMLInputElement,
  React.InputHTMLAttributes<HTMLInputElement>
>(({ className, type = "text", ...props }, ref) => (
  <input
    ref={ref}
    type={type}
    className={cn(baseInputClasses, "h-10 py-2", className)}
    {...props}
  />
));
TextField.displayName = "TextField";

export const TextAreaField = React.forwardRef<
  HTMLTextAreaElement,
  React.TextareaHTMLAttributes<HTMLTextAreaElement>
>(({ className, ...props }, ref) => (
  <textarea
    ref={ref}
    className={cn(baseInputClasses, "min-h-[104px] py-2.5", className)}
    {...props}
  />
));
TextAreaField.displayName = "TextAreaField";

export const SelectField = React.forwardRef<
  HTMLSelectElement,
  React.SelectHTMLAttributes<HTMLSelectElement>
>(({ className, children, ...props }, ref) => (
  <select
    ref={ref}
    className={cn(baseInputClasses, "h-10 py-2", className)}
    {...props}
  >
    {children}
  </select>
));
SelectField.displayName = "SelectField";

export function FieldLabel({
  htmlFor,
  children,
  hint,
  className,
}: {
  htmlFor?: string;
  children: React.ReactNode;
  hint?: string;
  className?: string;
}) {
  return (
    <div className={cn("flex items-baseline justify-between gap-2", className)}>
      <label
        htmlFor={htmlFor}
        className="text-sm font-medium text-ink"
      >
        {children}
      </label>
      {hint ? <span className="text-xs text-ink-subtle">{hint}</span> : null}
    </div>
  );
}

export function FieldError({ message }: { message?: string | null }) {
  if (!message) return null;
  return (
    <p role="alert" className="text-xs font-medium text-danger">
      {message}
    </p>
  );
}
