import type { WatchCriteria } from "@/lib/api/types";
import type { TabWatch } from "./watch";

/** A tab watch over `criteria`, with one placeholder chip per condition in each language. */
export function tabWatch(criteria: Omit<WatchCriteria, "version">): TabWatch {
  const keys = Object.keys(criteria).filter((key) => key !== "version");
  return {
    criteria: { version: 1, ...criteria },
    chips: {
      he: keys.map((key) => ({ key, label: `he:${key}` })),
      en: keys.map((key) => ({ key, label: `en:${key}` })),
    },
  };
}
