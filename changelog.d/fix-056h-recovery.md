### Fixed

- The new-listing announcements read every page of the recent publications, up to the service's high-water cursor, on the first read, after a reset or a return to the tab, and on each 5 s poll while the stream is down, so more than one page of missed cars is no longer lost. Reads are bounded to the 200 cars a tab remembers.
- An older recent-list read that answers after a newer one, or after an account change, no longer brings back a deleted car or raises a banner; a whole-list read drops listed cars the service no longer holds.
- A failed first read of the recent list is retried every 5 s while the tab is visible, even when the stream is healthy, and never turns into a banner of old cars.
- Cars whose auction ended, or that are past 30 minutes, are neither listed nor announced, and leave the banner and the list the moment they expire.
- Banner choices made by one account no longer carry over to the next one after a sign-in that reloads the shell.
