import { redirect } from "next/navigation";

export const runtime = 'edge';

export const dynamic = "force-dynamic";

/** Legacy bookmark alias: Automation / Cron is now Tab 2 of Agents & HR & Automation. */
export default function LegacyCronPage() {
  redirect("/agents?tab=automation");
}
