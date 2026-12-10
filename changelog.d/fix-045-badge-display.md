### Fixed

- Badge coverage counts only the sources a badge can require: the inspection report is no longer a possible or missing source, so a listing with licence, claims, mileage and service records shows Seller "4 of 4" and Car "3 of 3". Migration 0026 rewrites the stored badges and their trust rank (spec 045 CV-1, CV-2).
- An incomplete vehicle licence names the fields that failed. The seller reads each field and, where the licence differs from the registry, both values; a buyer reads one short line with the field names only (spec 045 LI-1 to LI-3).
- An uncovered claims history names its uncovered stretches in the reason itself, on the Seller badge and on the grey Car badge, in the web, the seller's email and the MCP results (spec 045 GP-1, TX-1).
