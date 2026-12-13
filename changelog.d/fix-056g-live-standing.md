### Fixed

- The detail page re-reads the viewer's standing whenever the bid count moves, so a first bid from the same account in another tab shows the lead; a viewer who has not bid is read once per new count, never in a loop (spec 056G G1, G2).
- A failed read of the viewer's bids, or of the closed auction's winner, is retried after 2, 5, 10 and 30 s while the tab is visible, and an unread standing stays unknown instead of reading as "no bid" (spec 056G G2, G3).
- A healthy stream that passes the deadline without a closing event reads for the close on the same bounded schedule, and badges, documents and facts are read from the listing alone every 60 s while the stream is healthy and the tab visible (spec 056G G3).
