### Fixed

- The new-listing announcements no longer keep a user ID in tab storage. Storage holds only the cursor and the IDs of cars already seen; an older entry that held an account or banner choices is rewritten without them when it is read.
- The banner mode and closed cars stay with one person through navigation, a locale change and a sign-in, and a guest's choices carry over when the guest signs in. A sign-out or another account starts on All with nothing closed, and no earlier choices show while the session check has not answered.
- After a full reload the banner choices start afresh, since nothing can prove who made them, while cars already seen are still not announced again.
- Blocked tab storage, including a `sessionStorage` getter that throws, no longer breaks the announcements.
