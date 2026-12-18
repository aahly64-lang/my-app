# Verification log

2026-12-18 · main 12fc813e baseline TypeScript check passed with installed dependencies.
Use npm install as in the existing CI. The base lockfile lacks expo-video, so npm ci failed on this base.

Python tests cover BOM CSV, quoted fields, reordered headers, service exceptions, after-midnight service,
station-level boarding, shared offsets, malformed input and atomic rollback.

Official archive fetched from MOT, dated 2026-12-17. SHA-256
54645ff39195caf6cba98ea0dd1d3d1b958ca725afee4e9569e870eb4d01aebf.
2026-12-18 through 2027-01-17. 35,385 stop records and 7,824 route records.
30,840 distinct referenced stops, 7,819 routes with patterns, 8,014 patterns, 289,484 active trip
templates and 11,073,080 corresponding stop events. 35,690 templates had no active day in range,
380 had inconsistent sequence/times. Output 29,556,736 bytes. No missing stops after retaining
terminals referenced directly by trips. Counts describe this snapshot only.

Node 24: six fixture tests passed plus a national feed test exercising line and stop lookup,
direct travel and same-stop changes. Cross-checked trip 50090936_181226 against raw stop_times,
23 calls from 06:00:00 to 07:01:59. These are timetable values, not observations.

Preview checkpoint 2026-12-18. Freshly staged Expo SDK 52.0.49, SQLite 15.1.4, React Native 0.76.9.
Root and staged TypeScript checks passed. Root Android export passed. Preview Android prebuild passed
with the SDK 52 bare template 52.0.79 after automatic template download failed here.
Preview Expo Android export succeeded. Verified the exported asset byte-for-byte against israel.db.
Screen smoke test passed with real schedule queries and mocked location, storage and UI primitives.
Covers search, favoriting, remount, journey selection, line direction, and denying location access.
Manifest build check confirmed location is foreground only and backup is disabled in the preview.

These checks do not establish Android rendering, SQLite asset import on device, actual GPS,
TalkBack behavior, smoothness on busy routes, device battery use or APK installation.

Query performance pass after the first preview build request. Compared the two planners across
172 origin/destination pairs at a fixed Sunday departure. All departure and arrival lists matched.
171 pairs also matched by trip and transfer ID. For the final place of one result, two onward trips
shared identical times and stop. The new ordering breaks ties by trip ID. In a single desktop run,
the central Tel Aviv station pair went from about 863 ms to 31 ms. No device benchmark yet.
Re-ran engine tests, screen test, preview typecheck and Expo export after this optimization.

GitHub run 50287239870 failed on the MOT connection after three attempts (curl exit 28).
Pinned the locally verified official schedule for a repeatable preview. Check compressed and
uncompressed SHA-256 and current coverage in Israel before packaging. Fixture instructions in
tests/fixtures/README.md. The normal importer remains available for refreshing from source.
