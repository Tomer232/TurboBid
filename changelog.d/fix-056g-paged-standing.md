### Fixed

- Car page: a bidder with bids on more than 100 cars is placed by reading the later pages of their bids, so a leader whose entry is past the first page never gets "Place bid" on. A buyer absent from every page can still bid; a failed page, or pages reordered by a bid meanwhile, keep bidding off and are read again a bounded number of times. Recovery after a lost bid response reads the same pages and never posts a bid.
