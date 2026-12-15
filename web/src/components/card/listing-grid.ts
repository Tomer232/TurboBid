import { cn } from "@/lib/utils";

// Auto-fit collapses empty tracks and measures the page column beside chat.
// Browse keeps at most four columns, and two 8px apart on a phone (G-4). The two short home rows share
// the page, and on a phone each becomes a sideways row of 168px cards (G-4).
const COLUMNS = {
  search: "grid-cols-[repeat(auto-fit,minmax(min(100%,224px),1fr))]",
  browse: "grid-cols-[repeat(auto-fit,minmax(min(100%,max(224px,25%_-_12px)),1fr))] max-md:grid-cols-2 max-md:gap-x-2",
  row: "grid-cols-[repeat(auto-fit,minmax(min(100%,180px),1fr))] max-md:flex max-md:snap-x max-md:overflow-x-auto max-md:pb-2 max-md:*:w-42 max-md:*:flex-none max-md:*:snap-start",
};

export function listingGrid(view: keyof typeof COLUMNS, count: number): string {
  return cn(
    "grid gap-x-4",
    view === "row" ? "gap-y-4" : "gap-y-6",
    COLUMNS[view],
    count === 1 && "max-w-[480px]",
    count === 2 && "max-w-[976px]",
  );
}
