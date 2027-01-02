"use client";

import { SecureLink as Link } from "@/components/shared/secure-link";
import { usePathname } from "next/navigation";
import { Kanban, LayoutList } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * Board / Table switch rendered above the pipeline views.
 *
 * Two modes:
 *  - standalone `/pipeline` page → renders links that navigate to `?view=table`
 *    (unchanged behaviour);
 *  - inside the Lead Management hub → the host passes `onChange`, so the switch
 *    becomes a controlled button group. That keeps the hub's `?tab=pipeline`
 *    in the URL instead of navigating away from the hub tab.
 */
export function PipelineViewSwitch({
  initial,
  view: controlledView,
  onChange,
}: {
  initial?: string;
  /** Controlled value (hub mode). */
  view?: string;
  /** When provided the switch renders buttons instead of links. */
  onChange?: (next: "board" | "table") => void;
}) {
  const pathname = usePathname();
  const current = controlledView || initial || "board";

  const tabs = [
    { key: "board" as const, label: "Kanban Pipeline", icon: Kanban },
    { key: "table" as const, label: "Data Table", icon: LayoutList },
  ];

  return (
    <div className="flex gap-1 overflow-x-auto no-scrollbar border-b bg-white px-3 pt-2 sm:px-4 lg:px-6">
      {tabs.map((t) => {
        const active = current === t.key;
        const className = cn(
          "flex min-h-[44px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-t-lg px-3 py-2.5 text-sm font-semibold transition",
          active ? "bg-blue-50 text-blue-700" : "text-slate-500 hover:bg-slate-50",
        );

        if (onChange) {
          return (
            <button
              key={t.key}
              type="button"
              onClick={() => onChange(t.key)}
              aria-pressed={active}
              className={className}
            >
              <t.icon className="h-3.5 w-3.5" />
              {t.label}
            </button>
          );
        }

        return (
          <Link key={t.key} href={`${pathname}${t.key === "table" ? "?view=table" : ""}`} className={className}>
            <t.icon className="h-3.5 w-3.5" />
            {t.label}
          </Link>
        );
      })}
    </div>
  );
}
