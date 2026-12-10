### Fixed

- The buyer guard masks amounts printed in a document table: a number in a cell whose column header names money (premium, excess, price, total and the rest of the price labels, in Hebrew or English) or a currency is removed from transcript chunks, the model's context and Langfuse text, even with no currency sign in the cell. Columns under other headers (years, kilometres, dates, counts) keep their numbers, and the listing's own prices stay visible (spec 043 GD-7).
