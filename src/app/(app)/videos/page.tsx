import { VideoStudio } from "@/components/staff/video-studio";
import { requireStaffPage } from "@/lib/auth";
import { requireMenuAccess } from "@/lib/menu-guard";

export const dynamic = "force-dynamic";

export default async function VideosPage() {
  await requireStaffPage();
  await requireMenuAccess("videos");
  return <VideoStudio />;
}
