const INDEXED_FACT = /^(claims_period|claim|service_visit|equipment|note)\.([1-9]\d*)(?:\.(.+))?$/;

/** A catalogue key shared by all the items of an indexed kind. */
export function documentFactName(name: string): string {
  const match = INDEXED_FACT.exec(name);
  if (!match) return name;
  const [, kind, , field] = match;
  return field ? `${kind}.${field}` : kind;
}

export const DOCUMENT_GROUPS = [
  "identity", "claims_period", "claim", "use", "service_visit", "inspection", "mileage", "equipment", "note",
] as const;

type DocumentGroup = (typeof DOCUMENT_GROUPS)[number];

export function documentFactGroup(name: string): { group: DocumentGroup; item: number } {
  const indexed = INDEXED_FACT.exec(name);
  if (indexed) return { group: indexed[1] as DocumentGroup, item: Number(indexed[2]) };
  if (name.startsWith("inspection.") || name.startsWith("finding.")) return { group: "inspection", item: 0 };
  if (name === "odometer") return { group: "mileage", item: 0 };
  if (name === "use") return { group: "use", item: 0 };
  return { group: "identity", item: 0 };
}
