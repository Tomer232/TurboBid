import { useTranslations } from "next-intl";
import { BIDI_TAGS, Foreign } from "@/components/text/Bidi";
import { Badge } from "@/components/ui/badge";
import type { DocumentFactOut, SellerDocumentFactOut } from "@/lib/api/types";
import { DOCUMENT_GROUPS, documentFactGroup } from "./document-fact-names";
import { FACT_LIST } from "./fact-list";
import { FactValue, useFactName } from "./FactValue";

type Fact = DocumentFactOut | SellerDocumentFactOut;

function VerifiedMark({ status }: { status: SellerDocumentFactOut["status"] }) {
  const t = useTranslations("seller");
  return (
    <span className={status === "verified" ? "text-verified" : "text-seller"}>
      ({t(status === "verified" ? "fact_verified" : "fact_unverified")})
    </span>
  );
}

function FieldValue({ fact, showEvidence }: { fact: Fact; showEvidence: boolean }) {
  const t = useTranslations();
  return (
    <>
      <FactValue fact={fact} />
      {showEvidence ? (
        <>
          {fact.quote && <q className="block text-ink-muted"><Foreign>{fact.quote}</Foreign></q>}
          {fact.page !== null && (
            <span className="text-ink-muted">
              {!fact.quote && " "}
              {t.rich("listing.page", { page: fact.page, ...BIDI_TAGS })}
            </span>
          )}
        </>
      ) : "status" in fact && <> <VerifiedMark status={fact.status} /></>}
    </>
  );
}

function FactRow({ facts, showEvidence }: { facts: Fact[]; showEvidence: boolean }) {
  const t = useTranslations("document_facts");
  const factName = useFactName();
  const garage = facts.find((fact) => fact.garage_registered);
  return (
    <>
      <dl className={FACT_LIST}>
        {facts.map((fact) => (
          <div key={fact.id} className="min-w-0">
            <dt className="text-ink-muted">{factName(fact.name)}</dt>
            <dd className="wrap-anywhere"><FieldValue fact={fact} showEvidence={showEvidence} /></dd>
          </div>
        ))}
      </dl>
      {garage && (
        <Badge className="bg-verified-tint text-verified normal-case">
          {garage.registered_garage_name
            ? t.rich("registered_garage_with_name", { name: garage.registered_garage_name, ...BIDI_TAGS })
            : t("registered_garage")}
        </Badge>
      )}
    </>
  );
}

/** TB-9, TB-9a, TB-10: keep each visit or claim together across the seller, chat and public views. */
export function GroupedDocumentFacts({ facts, showEvidence = false }: { facts: Fact[]; showEvidence?: boolean }) {
  const t = useTranslations("document_facts");
  const groups = new Map<string, Map<number, Fact[]>>();
  for (const fact of facts) {
    const { group, item } = documentFactGroup(fact.name);
    const rows = groups.get(group) ?? new Map<number, Fact[]>();
    const fields = rows.get(item) ?? [];
    fields.push(fact);
    rows.set(item, fields);
    groups.set(group, rows);
  }

  return (
    <div className="type-body-sm flex flex-col gap-3">
      {DOCUMENT_GROUPS.map((group) => {
        const rows = groups.get(group);
        if (!rows) return null;
        const singleRow = rows.get(0);
        return (
          <div key={group} role="group" className="flex flex-col gap-2" aria-label={t(`groups.${group}`)}>
            <p className="font-semibold">{t(`groups.${group}`)}</p>
            {singleRow ? <FactRow facts={singleRow} showEvidence={showEvidence} /> : (
              <ol className="flex list-decimal flex-col gap-2 ps-5">
                {[...rows].sort(([a], [b]) => a - b).map(([item, fields]) => (
                  <li key={item} value={item} className="border-s border-line ps-2">
                    <FactRow facts={fields} showEvidence={showEvidence} />
                  </li>
                ))}
              </ol>
            )}
          </div>
        );
      })}
    </div>
  );
}
