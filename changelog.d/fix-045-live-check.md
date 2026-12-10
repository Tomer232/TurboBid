### Fixed

- After a vehicle licence is read again with a transcript, a field verifies when its quote holds on the file's text layer or on the transcript, and a VIN quoted with its two halves swapped verifies when the page holds the whole VIN (spec 045 LQ-4, LQ-5).
- The reader takes a car's year only from a printed model or manufacture year, never from the road, registration or ownership date (spec 045 LQ-6).
- A licence no longer needs a year to match the registry: the match is plate, VIN, model and validity date. A year the licence does show that differs from the registry is still named in `seller.licence_incomplete` (spec 045 LQ-7).
- A VIN or VIN ending that equals the listing's plate, as on a protection certificate's "licence/chassis number" line, is kept `unverified`, so the document is no longer marked another car's (spec 045 OC-3).
