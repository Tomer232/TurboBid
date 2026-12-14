"use client";

import { useParams } from "next/navigation";
import type { ReactNode } from "react";
import { ConversationProvider } from "@/components/conversation/ConversationProvider";
import { ReturnGuard } from "@/components/session/ReturnGuard";
import { SessionProvider } from "@/components/session/SessionProvider";
import { DIRECTIONS } from "@/i18n/routing";
import { FONT_VARIABLES } from "./fonts";
import "./globals.css";

/** Keep tab state above the changing locale segment. The URL still sets both document attributes. */
export default function RootLayout({ children }: { children: ReactNode }) {
  const { locale } = useParams();
  const language = locale === "en" ? "en" : "he";
  return (
    <html lang={language} dir={DIRECTIONS[language]} className={FONT_VARIABLES}>
      <body>
        <SessionProvider>
          <ReturnGuard />
          <ConversationProvider>{children}</ConversationProvider>
        </SessionProvider>
      </body>
    </html>
  );
}
