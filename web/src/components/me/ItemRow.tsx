import type { ReactNode } from "react";
import { CoverPhoto } from "@/components/card/CoverPhoto";
import { useEnumLabel } from "@/components/listing/CarFacts";
import { Mileage } from "@/components/listing/Mileage";
import { Ltr } from "@/components/text/Bidi";
import { Card } from "@/components/ui/card";
import { Link } from "@/i18n/navigation";
import type { ListingOut } from "@/lib/api/types";
import { isPersonalImport } from "@/lib/car";

// 061G: the Paper account row's photo, 176px wide at 4:3 from 640px, 96px on a phone.
const PHOTO =
  "relative grid aspect-[4/3] w-24 flex-none place-items-center self-start overflow-hidden rounded-photo bg-surface-3 text-center text-ink-muted sm:w-44";

interface ItemRowProps {
  href: string;
  title: string;
  /** The API path of the car's first photo, or undefined when it has none. */
  photoPath: string | undefined;
  /** Where the item stands, as a pill beside its title. */
  status: ReactNode;
  children: ReactNode;
}

/** One row of my listings or my bids: the car's photo at the inline start, then its title as
 * a link, its status and its details. */
export function ItemRow({ href, title, photoPath, status, children }: ItemRowProps) {
  return (
    <li>
      <article className="flex gap-4 border-t border-ink py-4">
        <div className={PHOTO}>
          <CoverPhoto path={photoPath} sizes="(min-width: 640px) 176px, 96px" className="object-cover" fallbackClassName="type-label" />
        </div>
        <div className="flex min-w-0 flex-1 flex-col gap-2">
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
            <h2 className="type-card-title wrap-anywhere">
              {/* The row's only link, so a one-line title still takes a 44px tap. */}
              <Link href={href} dir="auto" className="foreign touch-target relative inline-block text-ink no-underline hover:text-brand">
                {title}
              </Link>
            </h2>
            {status}
          </div>
          {children}
        </div>
      </article>
    </li>
  );
}

/** The row's facts line: the plate when given, then mileage and gearbox. A missing mileage is a
 * dash, never a made-up number; zero stays zero. */
export function ItemFacts({ listing, plate }: { listing: ListingOut; plate?: ReactNode }) {
  const enumLabel = useEnumLabel();
  const gearbox = isPersonalImport(listing.car) ? null : enumLabel("gearbox", listing.car.specs?.gearbox);
  // Spec 061: an incomplete intake may reach a list without a mileage, and must show a dash.
  const mileage: number | null | undefined = listing.mileage;
  return (
    <p className="font-mono text-[12px] leading-4 text-ink-muted tabular-nums" data-testid="item-facts">
      {plate && <>{plate} · </>}
      {typeof mileage === "number" ? <Mileage km={mileage} /> : <Ltr>—</Ltr>}
      {gearbox && <> · {gearbox}</>}
    </p>
  );
}

/** One figure of a row: a label and its value. A value never breaks or shrinks: an exact price,
 * date or time left reads as one unit, so the figure takes at least its value's width and the
 * row moves it to the next line instead (ItemFigures). */
export function ItemFigure({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-1 flex-col">
      <dt className="text-[13px] leading-[18px] text-ink-muted">{label}</dt>
      <dd className="whitespace-nowrap">{children}</dd>
    </div>
  );
}

/** What my listings or my bids say when there is nothing in them. */
export function EmptyItems({ children }: { children: ReactNode }) {
  return (
    <Card className="p-6">
      <p>{children}</p>
    </Card>
  );
}
