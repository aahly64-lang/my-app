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
