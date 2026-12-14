### Fixed

- A document upload or removal that interrupts the owner read after a photo change now starts a fresh owner read, so Send for checks and "all photos passed" no longer wait forever; a fresh read that fails offers Refresh photo check (056J2).
- The local mock now answers like listing-service for order versions, refusal order, refused covers, removing a live car's last photo and a closure during a pending proposal (056J2).
