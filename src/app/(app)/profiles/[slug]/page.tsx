import { redirect } from "next/navigation";
import { AgentProfileView } from "@/components/agent/agent-profile-view";
import { getSessionUser, isStaff, publicProfileBySlug } from "@/lib/edge-page";

export const runtime = 'edge';

export const dynamic = "force-dynamic";

/**
 * Shareable unique profile URL: `/profiles/<unique_slug>` (e.g. `agent-one-024823`).
 *
 * Resolves the slug against `profiles.profile_slug` (case-insensitive) and
 * renders that user's profile. An agent who opens someone else's slug is sent
 * to their own profile; management sees the mirror profile, exactly like
 * `/agents/[id]`.
 */
export default async function ProfileBySlugPage({ params }: { params: Promise<{ slug: string }> }) {
  const viewer = await getSessionUser();
  if (!viewer) redirect("/login");

  const { slug: rawSlug } = await params;
  const slug = decodeURIComponent(String(rawSlug ?? "")).trim().toLowerCase();

  const hit = await publicProfileBySlug<{ userId: string }>(slug);
  const userId: string | null = hit?.userId ?? null;

  if (!userId) redirect(isStaff(viewer.role) ? "/agents" : "/agent/profile");
  if (!isStaff(viewer.role) && userId !== viewer.id) redirect("/agent/profile");

  if (userId === viewer.id && !isStaff(viewer.role)) redirect("/agent/profile");
  return <AgentProfileView targetUserId={userId} />;
}
