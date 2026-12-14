### Fixed

- Car page: a bidder with bids on more than 1,000 cars is placed again. The search through their bids reads as many pages as the first page's total calls for, each at most once, instead of giving up after 10 pages and leaving bidding off on every new car. It still stops on a changed total, a repeated listing, or a page shorter than it should be, and never calls a buyer absent without having seen every listing.
