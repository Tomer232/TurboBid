### Changed

- My bids, My listings and the seller view follow the tab's one live feed (056 Demo G). When a listed auction takes a bid or closes, the page reads the signed-in user's list or owner view again through the existing authorized API, so standings and closures update without a reload. Reads run one at a time, late answers for another account or after sign-out are dropped, a deleted listing cannot come back, and the page recovers on reset, on the tab's return and with a 5 s poll while the stream is down.
