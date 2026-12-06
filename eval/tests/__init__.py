"""A package, so pytest names these modules `tests.*`. Without it, pytest's importlib mode
names them `eval.tests.*` after the folder and puts an empty `eval` module in front of the
runner's own `eval` package."""
