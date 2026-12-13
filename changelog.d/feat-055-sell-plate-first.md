### Changed

- The sell chat takes the plate first (spec 055). A message that is only a plate is read by listing-service without a model call, so a bare plate as the first message now finds the car, and works while agent-service is down. A message with other words around it asks the model for the plate alone.
- Until a new car's plate is valid, a sell turn answers about the plate only: the draft is empty, no car card, `missing` is `["plate"]`. Mileage, prices and a length given before then are dropped, and the new problem `plate_required_first` tells the seller why, in Hebrew and English. A plate live under another seller now leaves the draft too.
