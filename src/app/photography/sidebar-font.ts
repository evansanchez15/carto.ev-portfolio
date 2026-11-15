import type { CSSProperties } from "react";
import localFont from "next/font/local";

// The /photography sidebar's typeface (name, filters, About; also the mobile tab row): Noto Sans JP,
// self-hosted, Latin characters only. The sidebar has no Japanese text.
//
// Why local and not next/font/google: Google serves Noto Sans JP as ~124 unicode-range slices, and
// next/font/google downloads every one at build time even with `subsets: ["latin"]` (the option
// only controls preloading), so each build made ~248 requests to Google and intermittently failed.
//
// The two files are static 400 and 900 instances of Google's own `latin` slice of the variable
// font (218 characters: Basic Latin, Latin-1, common punctuation; kerning kept), made with
// fontTools' varLib.instancer, ~13 KB each. Same outlines and vertical metrics as the Google
// version, so the measured name offsets in PhotoBrowser.tsx still hold. Licence: SIL Open Font
// License 1.1 (© Adobe; see the name table and https://openfontlicense.org).
const notoSansJP = localFont({
  src: [
    { path: "./fonts/NotoSansJP-Latin-400.woff2", weight: "400", style: "normal" },
    { path: "./fonts/NotoSansJP-Latin-900.woff2", weight: "900", style: "normal" },
  ],
  display: "swap",
});

/** Filters and About. */
export const sidebarFont: CSSProperties = { fontFamily: notoSansJP.style.fontFamily, fontWeight: 400 };

/** "EVAN / SANCHEZ": the heaviest weight, so it stays the boldest thing in the sidebar. */
export const sidebarNameFont: CSSProperties = { fontFamily: notoSansJP.style.fontFamily, fontWeight: 900 };
