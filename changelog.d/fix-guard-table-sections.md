### Fixed

- The buyer guard keeps a table's money columns across its section labels: a line without `|` inside a table, such as "כיסויים בסיסיים:", no longer ends the table, so the premiums and excesses printed below it are masked too. Only a blank line ends a table (spec 043 GD-7).
