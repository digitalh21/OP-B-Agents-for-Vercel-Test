import { FilesManager } from "@/components/staff/files-manager";
import { requireStaffPage } from "@/lib/edge-page";
import { requireMenuAccess } from "@/lib/edge-page";

export const runtime = 'edge';

export const dynamic = "force-dynamic";

export default async function FilesPage() {
  await requireStaffPage();
  await requireMenuAccess("files");
  return <FilesManager />;
}
