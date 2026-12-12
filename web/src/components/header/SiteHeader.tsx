import { Link } from "@/i18n/navigation";
import { AccountMenu } from "./AccountMenu";
import { HeaderWheel } from "./HeaderWheel";
import { LanguageSwitch } from "./LanguageSwitch";
import { MainNav } from "./MainNav";
import { NotificationBell } from "./NotificationBell";

// Photo Finish: a restrained masthead on paper, ruled off in ink. It stays at the top from 700px;
// on a phone the chat bar is the only fixed element (CP-11).
const HEADER = "z-3 border-b border-ink bg-surface-0 md:sticky md:top-0";

// The wordmark: the wheel, then condensed italic capitals with "Bid" in vermilion. Read as one
// word, "TurboBid": the wheel is decoration.
const WORDMARK =
  "inline-flex items-center gap-[2px] font-wordmark text-[40px] leading-[0.9] font-extrabold tracking-[-0.05em] whitespace-nowrap text-ink italic no-underline hover:text-ink max-md:text-[32px]";

/** SH-1: one row: the wordmark, the site links, then the language switch and the account. */
export function SiteHeader() {
  return (
    <header className={HEADER}>
      <div className="relative mx-auto flex min-h-19 max-w-content items-center gap-8 px-[clamp(16px,4.3vw,56px)] max-md:min-h-15.5 max-md:gap-2 md:max-lg:gap-3">
        <Link href="/" lang="en" dir="ltr" className={WORDMARK}>
          <HeaderWheel />
          <span>
            Turbo<span className="text-brand">Bid</span>
          </span>
        </Link>
        <MainNav />
        <div className="ms-auto flex min-w-0 items-center gap-3 max-lg:gap-1">
          <LanguageSwitch />
          <NotificationBell />
          <AccountMenu />
        </div>
      </div>
    </header>
  );
}
