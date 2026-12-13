### Added
- Card titles use one shared `card-title` type style (24/24, 800, uppercase Latin, Heebo for Hebrew), and photo slots and the price strip use the named 2px photo radius (061D U3.2c).

### Fixed
- A cover that is missing, returns 404 or cannot be decoded shows the "No photo" text in the same slot on full and compact cards and the home carousel, with no broken icon or retry; a late failure of an earlier car never blanks the next car's cover (061D U3.2b).
- The bell says the unread count is unavailable when it cannot be read, instead of showing zero (061D U3.4, A8).
- The signed-in Hebrew header no longer scrolls sideways at 320px: under 360px the header row, the wordmark and the language link tighten (061D U3.4, F11).
