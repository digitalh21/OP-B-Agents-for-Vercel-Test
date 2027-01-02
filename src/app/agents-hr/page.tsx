import { redirect } from "next/navigation";

export const runtime = 'edge';

export const dynamic = "force-dynamic";

/** Legacy bookmark alias: Agents & HR is now Tab 1 of Agents & HR & Automation. */
export default function LegacyAgentsHrPage() {
  redirect("/agents?tab=agents-hr");
}
