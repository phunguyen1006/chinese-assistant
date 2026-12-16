# Chinese Learning Assistant

An English-language study window for Anki Desktop. See [usage and settings](addon/README.md) and [design notes](DESIGN.md).

The add-on lives in `addon/`. Run `python3 build.py` to package it in `dist/`. Install the package with Tools → Add-ons → Install from file in Anki. The existing package identifier is preserved for upgrades. The 1.0 package is a rollback copy.

## Local UI checks

Run `node tests/preview.cjs test-results/fixture.json` with Playwright Core on the Node module path and Google Chrome installed. The fixture contains a local review snapshot and is intentionally excluded from version control. It provides the prepared data, word details, and card-check responses for the mocked Anki bridge. The checks cover both themes, seven window sizes, navigation and exercises. The mock never adds or edits cards. Screenshots and test output stay in `test-results/`.
