import { useTranslations } from "next-intl";
import { useId } from "react";

const SUGGESTIONS = ["hybrid", "documented_automatic", "fun_manual", "cheapest_family"] as const;

// Photo Finish ChatBar: ink-ruled pills above the bar, one scrolling row under 1024px, where
// two rows would lift the bar over the hero's actions. Each takes a 44px tap though it is
// drawn 36px (34px on a phone) tall.
const ROW = "flex gap-2 max-lg:-mx-1 max-lg:overflow-x-auto max-lg:px-1 max-lg:py-1.5 lg:flex-wrap lg:justify-center";
// 061H: from 1024px the row may run past the 760px bar to the page's gutter, so the four Hebrew
// suggestions stay one line on a laptop and leave the section headings under the hero clear.
const ROW_BOX = "lg:w-max lg:max-w-[calc(100vw-2*var(--space-6))] lg:self-center";
const CHIP =
  "touch-target relative h-9 flex-none cursor-pointer rounded-full border border-ink bg-surface-1 px-4 text-[15px] leading-5 font-semibold whitespace-nowrap text-ink hover:bg-surface-2 max-md:h-8.5 max-md:px-3";

/** G-3: example searches above the idle home bar. A suggestion is the same request as typing
 * its words and pressing Find (061E U4.1), so it carries no filter of its own. */
export function SearchSuggestions({ onPick }: { onPick: (words: string) => void }) {
  const t = useTranslations("chat.suggestions");
  const labelId = useId();

  return (
    <div className={ROW_BOX}>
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
