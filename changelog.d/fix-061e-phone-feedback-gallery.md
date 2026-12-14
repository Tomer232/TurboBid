### Fixed

- A tapped car card now shows "Opening…" on slow phones too: the mark is placed with the press and revealed after its 100ms quiet time without waiting for another render, which the arriving car page used to block (061E U4.5).
- A car page photo that fails to load (a 404 or an image that cannot be decoded) shows the localized "No photo" text in its place, in the gallery and the viewer, instead of a broken image, and is asked for only once per visit (061E U4.2b).
