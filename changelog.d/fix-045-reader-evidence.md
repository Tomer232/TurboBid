### Fixed

- A vehicle licence whose text layer holds only the values is read once more with a transcript when a plate, VIN, model, year, validity date or ownership date cannot be confirmed from the layer, so labelled quotes verify (spec 045 LQ-1, LQ-2).
- A claims period's dates, a licence's validity and ownership dates, its year and its model verify only when the quote prints that value; a quote holding only an insurance year no longer verifies a whole calendar year (spec 045 CY-1, LQ-3).
- The reader asks for a row named only by its insurance year to take the dates of the printed policy period, and never to turn a row "not insured with us" into a claims period (spec 045 CY-2).
- A PDF with a text layer on every page reports `read_method: text` even when its quotes are checked against a transcript because the layer is garbled (spec 045 OR-1).
- A document that prints the listing's plate is never marked another car's, even when the reading names another number on it as the plate; that other number is kept `unverified` (spec 045 OC-1).
