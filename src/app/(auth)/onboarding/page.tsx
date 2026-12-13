import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { AVATAR_BUCKET, getPublicStorageUrl } from "@/lib/supabase/storage";
import { isSupabaseConfigured } from "@/lib/env";
import { getSuggestedSkills } from "@/features/profiles/queries";
import { OnboardingWizard } from "@/features/auth/components/onboarding-wizard";

export const metadata: Metadata = {
  title: "Founder onboarding",
};

export default async function OnboardingPage() {
  if (!isSupabaseConfigured()) {
    return (
      <div className="mx-auto w-full max-w-2xl">
        <OnboardingWizard initialFullName="" initialUsername="" />
      </div>
    );
  }

  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect("/login");
  }

  const [{ data: profile }, suggestedSkills] = await Promise.all([
    supabase
      .from("profiles")
      .select("username, full_name, avatar_path, onboarding_completed")
      .eq("id", user.id)
      .maybeSingle(),
    getSuggestedSkills(),
  ]);

  if (profile?.onboarding_completed) {
    redirect("/feed");
  }

  return (
    <OnboardingWizard
      initialFullName={profile?.full_name ?? ""}
      initialUsername={profile?.username ?? ""}
      initialAvatarUrl={getPublicStorageUrl(AVATAR_BUCKET, profile?.avatar_path)}
      suggestedSkills={suggestedSkills.map((s) => s.name)}
    />
  );
}
