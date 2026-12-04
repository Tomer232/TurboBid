import type { ReactNode } from "react";

/** I-4.a: a plate, VIN, price, date, mileage or amount. Always left to right, in mono. */
export function Ltr({ children }: { children: ReactNode }) {
  return (
    <span dir="ltr" className="number">
      {children}
    </span>
  );
}

/** I-4.a: inline text whose language is not known (a display name, a quote). */
export function Foreign({ children }: { children: ReactNode }) {
  return (
    <bdi dir="auto" className="foreign">
      {children}
    </bdi>
  );
}

/** The tags catalogue sentences use around those values: `<ltr>` and `<foreign>`. */
export const BIDI_TAGS = {
  ltr: (chunks: ReactNode) => <Ltr>{chunks}</Ltr>,
  foreign: (chunks: ReactNode) => <Foreign>{chunks}</Foreign>,
};
