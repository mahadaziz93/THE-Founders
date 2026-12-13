export interface NavItem {
  label: string;
  href: string;
  iconName:
    | "home"
    | "bookmark"
    | "clapperboard"
    | "rocket"
    | "users"
    | "briefcase"
    | "vault"
    | "message"
    | "bell"
    | "settings";
  phaseTag?: string;
}

export const PRIMARY_NAV_ITEMS: NavItem[] = [
  { label: "Feed", href: "/feed", iconName: "home" },
  { label: "Network", href: "/network", iconName: "users" },
  { label: "Pitch Vault", href: "/pitches", iconName: "vault" },
  { label: "Messages", href: "/messages", iconName: "message" },
  { label: "Notifications", href: "/notifications", iconName: "bell" },
  { label: "Saved", href: "/saved", iconName: "bookmark" },
  { label: "Startups", href: "/startups", iconName: "rocket", phaseTag: "Next" },
  { label: "Reels", href: "/reels", iconName: "clapperboard", phaseTag: "Next" },
  {
    label: "Opportunities",
    href: "/opportunities",
    iconName: "briefcase",
    phaseTag: "P4",
  },
  { label: "Settings", href: "/settings", iconName: "settings" },
];
