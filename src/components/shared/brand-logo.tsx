import Image from "next/image";
import { cn } from "@/lib/utils";

export const OFFICIAL_LOGO_PATH = "/brand/the-founders-logo.jpg";

export type BrandLogoSize = "xs" | "sm" | "md" | "lg" | "xl";

const LOGO_DIMENSIONS: Record<
  BrandLogoSize,
  { px: number; boxClass: string; radiusClass: string }
> = {
  xs: { px: 24, boxClass: "h-6 w-6", radiusClass: "rounded-md" },
  sm: { px: 32, boxClass: "h-8 w-8", radiusClass: "rounded-xl" },
  md: { px: 36, boxClass: "h-9 w-9", radiusClass: "rounded-xl" },
  lg: { px: 44, boxClass: "h-11 w-11", radiusClass: "rounded-2xl" },
  xl: { px: 56, boxClass: "h-14 w-14", radiusClass: "rounded-2xl" },
};

export interface BrandLogoProps {
  size?: BrandLogoSize;
  priority?: boolean;
  className?: string;
}

/**
 * Renders the exact official standalone logo for The Founders, preserving the
 * original 1:1 artwork, gradient colors, shape, and proportions across light
 * and dark themes.
 */
export function BrandLogo({
  size = "md",
  priority = false,
  className,
}: BrandLogoProps) {
  const { px, boxClass, radiusClass } = LOGO_DIMENSIONS[size];

  return (
    <span
      className={cn(
        "relative inline-flex shrink-0 items-center justify-center overflow-hidden border border-border/60 bg-white shadow-sm",
        boxClass,
        radiusClass,
        className
      )}
    >
      <Image
        src={OFFICIAL_LOGO_PATH}
        alt="The Founders logo"
        width={px}
        height={px}
        priority={priority}
        className="h-full w-full object-contain"
      />
    </span>
  );
}
