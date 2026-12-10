# TurboBid · Photo Finish

The auction floor uses the scale and photography of a motoring magazine. Inside a listing, the interface reads like an inspection report. A buyer can see what is known, who supplied it and what still needs a seller response.

## Colour and type

The shipped theme is the paper variant in [tokens.json](tokens.json). The web token generator produces the CSS values during the build. Paper and ink carry most screens. Vermilion marks the brand and the editorial rule. Lilac identifies the agent and its cited answers. The partial-answer, seller-statement, risk and badge colours keep their distinct meanings. Each badge carries a label or marker as well as colour.

English headlines use Barlow Condensed ExtraBold, with its italic for the wordmark and accent line. Barlow carries controls and prose. Hebrew uses Heebo. IBM Plex Mono sets prices, dimensions, dates and other comparable values. The web app bundles the fonts and their licences. Bidirectional isolates preserve model names, currency and specifications while navigation and directional icons follow the locale.

## Shared components

Use the existing shadcn/ui and Radix components, Lucide icons, Tailwind utilities and next-intl catalogues. Shared buttons, fields, menus, alerts, dialogs and table treatments also apply to the seller and account pages. Hairline rules separate content, and interactive elements have a visible violet focus ring. Captions and form errors must be readable at phone widths.

## Screens and behavior

- The home spread pairs editorial artwork with a search action and a browse action. The caption identifies the Audi model study. Featured vehicles, auction cards and galleries draw their photos from the listing.
- The floating AI bar accepts buyer searches on the floor, seller intake through the existing chat flow, and buyer questions on a live car. Its reply or notice appears above the input. On a phone it is the only fixed element on a live car page.
- The listing file keeps badges, evidence and auction controls attached to the actual record. Cited answers, partial answers and seller statements are visually distinct. Preserve the source, page and missing-evidence information when available.
- Forms, uploads, pending checks, failed checks, retry, empty states and signed-in account views share the same type, colours and controls. English and Hebrew are first-class layouts.
- The orange artwork is an editorial asset. It must never be substituted for the seller's vehicle photos inside a listing.

The route and interaction contracts remain those in the product requirements and feature specs. The standalone design review served as a visual reference. Production calls, auth, uploads and auction rules continue through the normal application.
