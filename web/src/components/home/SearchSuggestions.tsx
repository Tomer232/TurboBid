import { useTranslations } from "next-intl";
import { useId } from "react";

const SUGGESTIONS = ["hybrid", "documented_automatic", "fun_manual", "cheapest_family"] as const;

// Photo Finish ChatBar: ink-ruled pills above the bar, one scrolling row on a phone. Each takes
// a 44px tap though it is drawn 36px (34px on a phone) tall.
const ROW = "flex gap-2 max-md:-mx-1 max-md:overflow-x-auto max-md:px-1 max-md:py-1.5 md:flex-wrap md:justify-center";
const CHIP =
  "touch-target relative h-9 flex-none cursor-pointer rounded-full border border-ink bg-surface-1 px-4 text-[15px] leading-5 font-semibold whitespace-nowrap text-ink hover:bg-surface-2 max-md:h-8.5 max-md:px-3";

/** G-3: example searches above the idle home bar. A suggestion is the same request as typing
 * its words and pressing Find (061E U4.1), so it carries no filter of its own. */
export function SearchSuggestions({ onPick }: { onPick: (words: string) => void }) {
  const t = useTranslations("chat.suggestions");
  const labelId = useId();

  return (
    <div>
      <p id={labelId} className="sr-only">
        {t("label")}
      </p>
      <ul className={ROW} aria-labelledby={labelId}>
        {SUGGESTIONS.map((key) => (
          <li key={key} className="flex-none">
            <button type="button" className={CHIP} onClick={() => onPick(t(key))}>
              {t(key)}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
