import { redirect } from "next/navigation";

export const runtime = 'edge';

export const dynamic = "force-dynamic";

/** Matrix/path alias for the Agents & HR & Automation hub row → the hub itself. */
export default function AgentsHubAliasPage() {
  redirect("/agents");
}
