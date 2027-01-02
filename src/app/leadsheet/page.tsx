import { redirect } from "next/navigation";

export const runtime = 'edge';

export const dynamic = "force-dynamic";

/** Legacy bookmark alias: the old `/leadsheet` path → Lead Management hub. */
export default function LegacyLeadsheetPage() {
  redirect("/lead-sheet");
}
