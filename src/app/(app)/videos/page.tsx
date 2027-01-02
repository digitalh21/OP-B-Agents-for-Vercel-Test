import { VideoStudio } from "@/components/staff/video-studio";
import { requireStaffPage } from "@/lib/edge-page";
import { requireMenuAccess } from "@/lib/edge-page";

export const runtime = 'edge';

export const dynamic = "force-dynamic";

export default async function VideosPage() {
  await requireStaffPage();
  await requireMenuAccess("videos");
  return <VideoStudio />;
}
