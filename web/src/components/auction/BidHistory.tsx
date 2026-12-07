import { useTranslations } from "next-intl";
import { Foreign, Ltr } from "@/components/text/Bidi";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useFormats } from "@/i18n/format";
import type { BidOut } from "@/lib/api/types";

/** B-6, U-6.a: every bid by display name, amount and time, newest first. */
export function BidHistory({ bids }: { bids: BidOut[] }) {
  const t = useTranslations("auction");
  const formats = useFormats();
  return (
    <section className="flex flex-col gap-2" aria-labelledby="history-heading">
      <h2 id="history-heading" className="type-h2">
        {t("history_heading")}
      </h2>
      {bids.length === 0 ? (
        <p className="text-ink-muted">{t("history_empty")}</p>
      ) : (
        <Table className="type-body-sm">
          <TableHeader>
            <TableRow className="border-line">
              <TableHead scope="col">{t("history_bidder")}</TableHead>
              <TableHead scope="col">{t("history_amount")}</TableHead>
              <TableHead scope="col">{t("history_time")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {bids.map((bid) => (
              <TableRow key={bid.id} className="border-line">
                <TableCell>
                  <Foreign>{bid.bidder.display_name}</Foreign>
                </TableCell>
                <TableCell>
                  <Ltr>{formats.price(bid.amount)}</Ltr>
                </TableCell>
                <TableCell>
                  <Ltr>{formats.dateTime(bid.created_at)}</Ltr>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </section>
  );
}
