### Fixed

- A bidder who confirms a bid while a car is published no longer sees the "New since you last looked" summary flash, or hears it, in the moment the dialog closes before focus returns to the amount. Banners now wait until focus has settled after typing or a dialog ends, and at most half a second when a dialog returns focus nowhere (NEW-2, 056H H1).
