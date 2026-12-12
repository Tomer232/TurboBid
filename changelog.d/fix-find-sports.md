### Fixed

- Find me a car: an explicit request for a sports car, sporty car, performance car or hot hatch, in English or Hebrew ("רכב ספורט", "מכונית ספורט", "הוט האץ'"), returns only cars whose registry make, model and trim name a known sporty version, picked before the 200-candidate cap. Styling packs such as N Line, GT Line and S line never count, a hot hatch request leaves out roadsters, and no other cars are added when none match or card ranking fails. Each result's "why" line names the sporty model.
- A request that is only "sports car" (or its Hebrew forms) skips both model calls; the request is still stored and counted against the hourly limit.
- Find no longer offers an auction whose end time has passed while the close job has not yet closed it.
