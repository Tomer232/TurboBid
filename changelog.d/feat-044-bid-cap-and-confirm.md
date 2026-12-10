### Added

- Confirm a bid's exact amount in a dialog before it is sent, and select the prefilled amount on focus so typing replaces it (spec 044 B-14, B-15).

### Changed

- Refuse bids above ₪5,000,000 (`422 bid_too_high`), starting prices outside ₪500 to ₪5,000,000 and reserves above ₪5,000,000, in the API, the sell chat and the web forms (spec 044 B-13, L-20).
