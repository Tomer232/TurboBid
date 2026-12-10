const INDEXED_FACT = /^(claims_period|claim|service_visit|equipment|note)\.([1-9]\d*)(?:\.(.+))?$/;

/** TB-9: resolve all items of an indexed kind to the same field label. */
export function documentFactCatalogueKey(name: string): string {
  const match = INDEXED_FACT.exec(name);
  if (!match) return name;
  const [, kind, , field] = match;
  return field ? `${kind}.${field}` : kind;
}

/** TB-9, TB-10: keep document groups in the same order wherever they are read. */
export const DOCUMENT_GROUPS = [
  "identity", "claims_period", "claim", "policy_period", "use", "service_visit", "inspection", "mileage", "equipment",
  "note",
] as const;

type DocumentGroup = (typeof DOCUMENT_GROUPS)[number];

/** TB-9: keep fields that share a kind and item number in one row. */
export function documentFactGroup(name: string): { group: DocumentGroup; item: number } {
  const indexed = INDEXED_FACT.exec(name);
  if (indexed) return { group: indexed[1] as DocumentGroup, item: Number(indexed[2]) };
  if (name.startsWith("inspection.")) return { group: "inspection", item: 0 };
  if (name.startsWith("policy_period.")) return { group: "policy_period", item: 0 };
  if (name === "odometer") return { group: "mileage", item: 0 };
  if (name === "use") return { group: "use", item: 0 };
  return { group: "identity", item: 0 };
}
