# Notice: Parliament material in this repository

This repository includes text adapted from the Standing Orders of the House of Representatives 2026, which took effect on 2 October 2026. Parliament publishes the Standing Orders on its website and lets anyone reuse them under the Creative Commons Attribution 4.0 International licence (CC BY 4.0).

## Attribution

This work includes part of Office of the Clerk/Parliamentary Service's Standing Orders of the House of Representatives 2026, which is licensed by the Clerk of the House of Representatives and/or the Parliamentary Corporation on behalf of Parliamentary Service for re-use under the Creative Commons Attribution 4.0 International licence. Full licence available at https://creativecommons.org/licenses/by/4.0/.

Parliament's copyright policy: https://www.parliament.nz/Copyright

## What we changed

Open Order split the text into sections and smaller search chunks. It recorded headings, paths and citation labels, added table row labels, and stored the result as JSON with checksums and source details. Table row labels are Open Order search locators, not official clause numbers.

This is not an official version of the Standing Orders. Check the official text published by Parliament before relying on it.

## Files covered

- `data/sources/standing-orders-2026-old-pack-sections.json`
- `data/sources/standing-orders-2026.provenance.json` and `data/sources/source-manifest.json`, which describe the source
- `tests/fixtures/so-pack.json`
- Standing Orders excerpts quoted in other test fixtures under `tests/fixtures/`, such as `pin-regions.json` and `provision-trees.json`

## Speakers' Rulings

This repository includes excerpts from Speakers' Rulings 2023 in its test files and in data derived from the rulings, along with ruling numbers, the publication title and checksums of the official PDF. Some test data that looks like a ruling was written for this project. The full set of rulings used by a deployment is fetched when that deployment is built and is not committed. See [docs/bundled-corpus.md](../docs/bundled-corpus.md). The Open Order service built from this code searches Speakers' Rulings 2023, which is credited as follows:

This work includes part of Office of the Clerk/Parliamentary Service's Speakers' Rulings 2023, which is licensed by the Clerk of the House of Representatives and/or the Parliamentary Corporation on behalf of Parliamentary Service for re-use under the Creative Commons Attribution 4.0 International licence. Full licence available at https://creativecommons.org/licenses/by/4.0/.

## Material not covered by this notice

- Parliamentary Practice in New Zealand is not licensed for reuse under CC BY. This repository does not include its text.
- Parliamentary debates (Hansard) are not covered by copyright. This repository does not include Hansard text.
- Material owned by others, and Parliament's official emblems and crest, are not covered by Parliament's licence. This repository does not use them.

## Other rights

The Apache License 2.0 that covers the software does not relicense this material. See [LICENSE-SCOPE.md](../LICENSE-SCOPE.md). Using this material does not mean that the New Zealand Parliament, the Office of the Clerk or Parliamentary Service endorses Open Order.
