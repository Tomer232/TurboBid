### Added

- Sell: a seller can delete the open draft from the seller conversation ("Delete draft" / "מחיקת הטיוטה", with a confirmation). The web app calls the existing `DELETE /sell/drafts/{id}` (PD-4) after any write on its way, forgets the car in the tab and shows the empty Sell start, so reopening Sell no longer brings the car back.
