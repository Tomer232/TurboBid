### Fixed

- A tapped car card's "Opening…" mark now appears on time on a slow phone that is already rendering the car page, as when a car is opened again after Back: the 100ms quiet time is held by the browser's compositor instead of a timer that waited for that work (061E U4.5).
- A car cover that fails to load is no longer asked for again when the page comes alive: next/image replays an error by requesting the image again, so the cover now reads its failure from the element (061D U3.2b).
