import createMiddleware from "next-intl/middleware";
import { routing } from "./i18n/routing";

// I-2.a: `/` goes to the NEXT_LOCALE cookie's locale, then Accept-Language, else Hebrew.
export default createMiddleware(routing);

export const config = {
  // Every page, but not the API rewrites, Next.js internals or files with an extension.
  matcher: "/((?!api|_next|.*\\..*).*)",
};
