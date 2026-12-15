### Added

- A versioned vehicle catalog dictionary (revision 063A.1), shared by listing-service and agent-service, names all 95 Ministry model spec columns. Each one has English and Hebrew labels, explanations, aliases and caveats, a type and unit, accepted values and the operations it allows. It also lists the soft search signals and the phrases that need a clarifying question. Nothing reads it in a buyer flow yet.
- listing-service can read a listing's catalog evidence by its exact model key (make code, model code, manufacture year and model type). The evidence is available for one listing, for many listings in one statement, and as allowlisted SQL conditions. Each value carries its state (known, missing, invalid, conflicting or stale), model scope, catalog date and dictionary revision. Nothing calls it from a public route yet.

### Changed

- The model spec import keeps every mapped flag value that is not exactly 0 or 1 in the row's private `extra` JSON, so catalog evidence can read it as invalid. The car card and registry facts still read any non-zero flag as present, as before.
