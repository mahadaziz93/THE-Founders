import { z } from "zod";

export const USERNAME_REGEX = /^[a-z0-9_]{3,30}$/;

export const USER_ROLE_VALUES = [
  "founder",
  "co_founder",
  "investor",
  "operator",
  "advisor",
  "builder",
] as const;

export const strongPasswordSchema = z
  .string()
  .min(8, "Password must be at least 8 characters.")
  .max(128, "Password is too long.")
  .regex(/[A-Z]/, "Include at least one uppercase letter.")
  .regex(/[a-z]/, "Include at least one lowercase letter.")
  .regex(/[0-9]/, "Include at least one number.");

export const signInSchema = z.object({
  email: z.string().trim().email("Enter a valid email address."),
  password: z.string().min(8, "Password must be at least 8 characters."),
});

export const signUpSchema = z.object({
  fullName: z
    .string()
    .trim()
    .min(2, "Full name must be at least 2 characters.")
    .max(100, "Full name must be 100 characters or fewer."),
  email: z.string().trim().email("Enter a valid email address."),
  password: strongPasswordSchema,
});

export const forgotPasswordSchema = z.object({
  email: z.string().trim().email("Enter a valid email address."),
});

export const resendVerificationSchema = z.object({
  email: z.string().trim().email("Enter a valid email address."),
});

export const resetPasswordSchema = z
  .object({
    password: strongPasswordSchema,
    confirmPassword: z.string(),
  })
  .refine((data) => data.password === data.confirmPassword, {
    message: "Passwords do not match.",
    path: ["confirmPassword"],
  });

export const onboardingSchema = z.object({
  username: z
    .string()
    .trim()
    .toLowerCase()
    .regex(
      USERNAME_REGEX,
      "Username must be 3–30 characters using lowercase letters, numbers, or underscores."
    ),
  fullName: z
    .string()
    .trim()
    .min(2, "Full name must be at least 2 characters.")
    .max(100, "Full name must be 100 characters or fewer."),
  primaryRole: z.enum(USER_ROLE_VALUES),
  headline: z
    .string()
    .trim()
    .min(4, "Add a concise headline (at least 4 characters).")
    .max(160, "Headline must be 160 characters or fewer."),
  location: z
    .string()
    .trim()
    .max(100, "Location must be 100 characters or fewer.")
    .optional()
    .or(z.literal("")),
  bio: z
    .string()
    .trim()
    .max(1500, "Bio must be 1,500 characters or fewer.")
    .optional()
    .or(z.literal("")),
  skills: z.array(z.string().trim().min(2).max(60)).max(15).default([]),
  industries: z.array(z.string().trim().min(1)).max(10).default([]),
  openTo: z.array(z.string().trim().min(1)).max(10).default([]),
});

export type SignInInput = z.infer<typeof signInSchema>;
export type SignUpInput = z.infer<typeof signUpSchema>;
export type ForgotPasswordInput = z.infer<typeof forgotPasswordSchema>;
export type ResetPasswordInput = z.infer<typeof resetPasswordSchema>;
export type OnboardingInput = z.infer<typeof onboardingSchema>;
