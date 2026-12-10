import localFont from "next/font/local";

// UI-3: Photo Finish's four faces ship with the app (OFL, licences beside the files), so a build
// needs no font download. Each static face declares the weight range it stands for, so the
// browser never fakes a bolder weight.
const barlowCondensed = localFont({
  src: [
    { path: "./fonts/BarlowCondensed-ExtraBold.ttf", weight: "700 900", style: "normal" },
    { path: "./fonts/BarlowCondensed-ExtraBoldItalic.ttf", weight: "700 900", style: "italic" },
  ],
  display: "swap",
  variable: "--font-barlow-condensed",
});

const barlow = localFont({
  src: [
    { path: "./fonts/Barlow-Regular.ttf", weight: "300 500", style: "normal" },
    { path: "./fonts/Barlow-SemiBold.ttf", weight: "600 900", style: "normal" },
  ],
  display: "swap",
  variable: "--font-barlow",
});

const heebo = localFont({
  src: [{ path: "./fonts/Heebo-Variable.ttf", weight: "100 900", style: "normal" }],
  display: "swap",
  variable: "--font-heebo",
});

const plexMono = localFont({
  src: [{ path: "./fonts/IBMPlexMono-Medium.ttf", weight: "400 700", style: "normal" }],
  display: "swap",
  variable: "--font-plex-mono",
});

export const FONT_VARIABLES = [barlowCondensed, barlow, heebo, plexMono]
  .map((font) => font.variable)
  .join(" ");
