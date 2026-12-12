import { FilesManager } from "@/components/staff/files-manager";
import { requireStaffPage } from "@/lib/auth";
import { requireMenuAccess } from "@/lib/menu-guard";

export const dynamic = "force-dynamic";

export default async function FilesPage() {
  await requireStaffPage();
  await requireMenuAccess("files");
  return <FilesManager />;
}
