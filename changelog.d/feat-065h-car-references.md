### Added

- 065H: the web app decides in the browser, without a model call, whether each buyer message is a search, a question about a car, a comparison, a bid or a sale, and which shown car it means: by make or model in Hebrew or English (including the registry's English names on a Hebrew page), colour, year, position, side, cheapest or dearest, or "it" for the car already being discussed. Words that describe a car to find, such as "רכב כחול אוטומטי", still go to Find.
- 065H: on home, a message about a shown car goes once to whoever answers or bids, with the cars it means. When two cars match, nothing matches, the photos and the registry disagree on a named colour, or more cars show than were recorded, the buyer picks from the cars that fit, and the original question or bid, amount included, goes on with the car picked. Until answering and bidding are connected, such messages search as before.
- 065H: a new search, Buy, Sell or leaving for another page forgets the car in focus and any choice still open, and replies from before it are not shown.
- 065H: `POST /listings/visible-facts` returns the public names, year, registry colour, price and any photo colour in conflict with the registry for up to 32 live listings, in one request, from the listing's cached colour review (no model call, no sign-in). Home asks it only when a message names a colour and some shown car's photo colour is unknown, so a card the buyer never opened can still raise a colour clarification; if the request fails, the cards' own colours decide.
- 065H: each car offered in a clarification shows its card's cover photo, when it has one.

### Fixed

- 065H: a statement describing the car the buyer wants, such as "אשתי רוצה רכב משפחתי גדול שכיף לנהוג בו" or a small car for a student, searches even when a car is in focus and the words say "it"; questions and bids about the car in focus still go to it.
- 065H: "compare these two" with no car on screen compares the last two cars opened, as before, instead of offering an empty choice.
- 065H: a car is taken for a question or bid only when it fits every word describing it ("the green Toyota" is not the blue one on screen); a car the words pick by name, colour, position, side or price outranks "it"; and a car the listing service reports gone is neither found again by name nor meant by "it".
