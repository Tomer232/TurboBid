import { useTranslations } from "next-intl";
import { useFactName } from "@/components/listing/FactValue";
import { Ltr } from "@/components/text/Bidi";
import { Alert } from "@/components/ui/alert";
import {
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import type { LicenceMismatch, StatusReason } from "@/lib/api/types";

/** On the flag tint the table's lines are `line-strong`, and its header cells are ink and wrap
 * like the values. `ps-0`: until 023d brings Tailwind's reset, a cell keeps the browser's own
 * 1px padding at its start. */
const ROW_LINE = "border-line-strong";
const HEADER_CELL = "ps-0 whitespace-normal text-ink";
const VALUE_CELL = "ps-0";

/** C-2: each field the licence and the registry disagree on, the two values side by side.
 * Fixed columns, so a long VIN wraps instead of widening a phone screen. */
function MismatchTable({ fields }: { fields: LicenceMismatch[] }) {
  const t = useTranslations("seller");
  const factName = useFactName();
  return (
    <Table className="type-body-sm table-fixed caption-top wrap-anywhere text-ink">
      <TableCaption className="type-label mt-0 text-start text-ink">{t("mismatch_caption")}</TableCaption>
      <TableHeader>
        <TableRow className={ROW_LINE}>
          <TableHead scope="col" className={HEADER_CELL}>
            {t("mismatch_field")}
          </TableHead>
          <TableHead scope="col" className={HEADER_CELL}>
            {t("mismatch_registry")}
          </TableHead>
          <TableHead scope="col" className={HEADER_CELL}>
            {t("mismatch_licence")}
          </TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {fields.map((field) => (
          <TableRow key={field.name} className={ROW_LINE}>
            <TableHead scope="row" className={HEADER_CELL}>
              {factName(field.name)}
            </TableHead>
            <TableCell className={VALUE_CELL}>
              <Ltr>{field.registry}</Ltr>
            </TableCell>
            <TableCell className={VALUE_CELL}>
              <Ltr>{field.licence}</Ltr>
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

/** W-3, AC-25: why the check failed, worded from its code, and for a licence mismatch what
 * differs. Its reason in flag on flag-tint (design README, Create a listing). */
export function CheckFailed({ reason }: { reason: StatusReason | null }) {
  const t = useTranslations("seller.check_failed");
  const code = reason?.code ?? "unknown";
  const fields = code === "licence_mismatch" ? (reason?.details?.fields ?? []) : [];
  return (
    <Alert variant="destructive" className="flex flex-col gap-2 rounded-md p-4">
      <p>{t.has(code) ? t(code) : t("unknown")}</p>
      {fields.length > 0 && <MismatchTable fields={fields} />}
    </Alert>
  );
}
