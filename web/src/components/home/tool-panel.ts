/** HM-8: the panel under the list's Filter and Sort buttons, at their inline end. Until
 * Tailwind's reset arrives (spec 023d), a display class beats the hidden attribute, so the
 * panel says it too. */
export const TOOL_PANEL =
  "absolute end-0 top-full z-2 mt-2 rounded-md border border-line bg-surface-1 [&[hidden]]:hidden";
