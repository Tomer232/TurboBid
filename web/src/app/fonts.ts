import { Archivo, IBM_Plex_Mono, IBM_Plex_Sans, IBM_Plex_Sans_Hebrew } from "next/font/google";

// UI-3: each face is loaded once, self-hosted by next/font, with `display: swap`.
const archivo = Archivo({
  subsets: ["latin"],
  weight: ["700", "800"],
  display: "swap",
  variable: "--font-archivo",
});

const plexSans = IBM_Plex_Sans({
  subsets: ["latin"],
  weight: ["400", "600"],
  display: "swap",
  variable: "--font-plex-sans",
});

const plexSansHebrew = IBM_Plex_Sans_Hebrew({
  subsets: ["hebrew", "latin"],
  weight: ["400", "600", "700"],
  display: "swap",
  variable: "--font-plex-sans-hebrew",
});

const plexMono = IBM_Plex_Mono({
  subsets: ["latin"],
  weight: ["500", "600"],
  display: "swap",
  variable: "--font-plex-mono",
});

export const FONT_VARIABLES = [archivo, plexSans, plexSansHebrew, plexMono]
  .map((font) => font.variable)
  .join(" ");
