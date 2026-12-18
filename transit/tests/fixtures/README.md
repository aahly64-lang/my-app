# Israeli schedule used for the Android preview

Public, static timetable from the [Israeli Ministry of Transport](https://www.gov.il/he/pages/gtfs_general_transit_feed_specifications).
Source [israel-public-transportation.zip](https://gtfs.mot.gov.il/gtfsfiles/israel-public-transportation.zip),
17 December 2026. The source digest, coverage, exclusions and tested counts are recorded in
[TESTS.md](../../docs/TESTS.md). This is a developer-processed snapshot, not an official app or live service.
The fixture contains only public timetable data. No favorites, user locations, documents or API keys.

The GitHub runner could not reach the Ministry host. This compressed fixture keeps the preview
reproducible. The production app does not load it. For a new preview use a fresh source, review
the build summary, run the tests and replace the dated fixture and the two checksums in the preview
workflow together. Do not append a stream of dated snapshots to the app repository. Use a dedicated
distribution channel for automated updates before integration.

From the repository root, reproduce a local test database from this exact snapshot with

```sh
mkdir -p transit/.cache
xz -dc transit/tests/fixtures/il-20261217.sqlite.xz > transit/.cache/israel.db
```

## Walking distances and platform labels for preview 0.4.0

The separate walking index walks-20261217.tsv.xz is derived from
[© OpenStreetMap contributors](https://www.openstreetmap.org/copyright) and made available under
[ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/).
The source is the 17 December 2026 Israel and Palestine extract from
[Geofabrik](https://download.geofabrik.de/asia/israel-and-palestine.html), PBF SHA-256
e984e2a71555892c0f6b67fee6d9b7918df31e3b8e3414f7656e94eaf4100cb4.
The first line is the exact input timetable DB checksum. Each remaining row gives two stop IDs
in lexical order, estimated outdoor metres, and flags (1 steps, 2 endpoint offset over 15 m,
4 terminal plaza). No row means no estimate. The file contains no private searches.
The full derived index is also available in the packaged SQLite walks table.

The platforms-20261217.tsv file contains the GTFS source SHA-256 and positive numeric
platforms parsed from stop_desc. Actual platforms can change. Rebuild using Python 3.12,
osmium 4.4.0, the exact GTFS archive, the timetable DB above and the matching regional PBF.

```sh
python3 transit/tools/enrich.py /path/to/israel-public-transportation.zip
python3 transit/tools/walks.py /path/to/region.osm.pbf transit/.cache/israel.db transit/tests/fixtures/walks-20261217.tsv.xz
```

When updating, revise the dates and checksum in enrich.py. Review the terminal approach
points, platform data and aliases. The preview discards the index if the source DB changes.
