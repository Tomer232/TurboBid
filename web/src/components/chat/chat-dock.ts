/** 061H: the floating chat dock's height from the window's bottom, which the dock keeps up to
 * date; globals.css reads it for scroll padding. */
export const CHAT_DOCK_CLEARANCE = "--chat-dock-clearance";

/** SH-3: room under a page's last content to scroll clear of the dock, however tall wrapped
 * suggestions or a notice make it. 132px is the haze alone, before the dock has measured. */
export const CHAT_DOCK_ROOM = "pb-[calc(var(--chat-dock-clearance,132px)+28px)]";
