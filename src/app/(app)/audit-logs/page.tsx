import { redirect } from "next/navigation";
import { requireStaffPage } from "@/lib/auth";
import { requireMenuAccess } from "@/lib/menu-guard";

export const dynamic = "force-dynamic";

/** Audit Trail moved into Agents & HR (final tab, with the Turso offload controls). */
export default async function AuditLogsPage() {
  await requireStaffPage();
  await requireMenuAccess("audit-logs");
  redirect("/agents?tab=audit");
}
