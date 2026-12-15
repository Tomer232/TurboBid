import { AccountMenu } from "./AccountMenu";
import { HeaderWheel } from "./HeaderWheel";
import { HomeLink } from "./HomeLink";
import { LanguageSwitch } from "./LanguageSwitch";
import { MainNav } from "./MainNav";
import { NotificationBell } from "./NotificationBell";

// Photo Finish: a restrained masthead on paper, ruled off in ink. It stays at the top from 768px;
// on a phone the chat bar is the only fixed element (CP-11). The 1px rule sits under the row, so
// the header is 76 + 1px from 768px and 56 + 1px on a phone (061H G-2).
const HEADER = "z-3 border-b border-ink bg-surface-0 md:sticky md:top-0";

// The wordmark: the wheel, then condensed italic capitals with "Bid" in vermilion. Read as one
// word, "TurboBid": the wheel is decoration. Its 22–36px capitals keep a 44px tap.
const WORDMARK =
  "touch-target relative inline-flex justify-self-start items-center gap-[2px] font-wordmark text-[40px] leading-[0.9] font-extrabold tracking-[-0.05em] whitespace-nowrap text-ink italic no-underline hover:text-ink max-lg:text-[32px] max-[420px]:text-[24px] max-[374px]:text-[17px]";

// 061D U3.4 (F11): under 360px a signed-in Hebrew row (the wordmark, the menu, "English", the
// bell and the account) is 22px wider than the phone, so the row and the wordmark tighten there.
// Under 420px the wordmark is smaller and the gutter 12px, 6px under 360px. The menu takes a 44px
// tap from a 40px box, 6px from its neighbour (U2.3). 061I: under 375px the wordmark drops to
// 17px so the small wheel fits beside it, the bell and account take 40px boxes too, and every
// control is 6px from the next, so "English" keeps clear of its neighbours; the gutter is 6px
// under 360px. From 768px, where the site links show, the wordmark keeps its phone size and the
// row its tighter gaps until 1024px.
// 065L: from 768px the row is three columns, the outer two of equal share, so Buy and Sell sit
// at the header's true centre whatever the wordmark and controls measure. A side wider than its
// share widens its column and moves the links aside rather than under it.
const ROW =
  "relative mx-auto flex md:grid md:grid-cols-[1fr_auto_1fr] min-h-19 max-w-content items-center gap-8 px-[clamp(16px,4.3vw,56px)] max-md:min-h-14 max-md:gap-2 md:max-lg:gap-1.5 max-[420px]:gap-1.5 max-[420px]:px-3 max-[360px]:px-1.5";
const CONTROLS = "ms-auto flex justify-self-end max-md:min-w-0 items-center gap-3 max-lg:gap-1 max-[374px]:gap-1.5";

/** SH-1: one row: the wordmark, the site links, then the language switch, the bell and the
 * account. */
export function SiteHeader() {
  return (
    <header className={HEADER}>
      <div className={ROW}>
        <HomeLink className={WORDMARK}>
          <HeaderWheel />
          <span>
            Turbo<span className="text-brand">Bid</span>
          </span>
        </HomeLink>
        <MainNav />
        <div className={CONTROLS}>
          <LanguageSwitch />
          <NotificationBell />
          <AccountMenu />
        </div>
      </div>
    </header>
  );
}
