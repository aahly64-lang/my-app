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

## Standalone Android build 0.1.0

GitHub Actions run [50288672654](https://github.com/aahly64-lang/my-app/actions/runs/50288672654)
on ccbe730da41f7608b8dee7e054d713319a880db6 passed on attempt 2 after a transient Maven HTTP 429.
The build uses the optimized planner. All 3 importer, 7 query and 1 mounted screen checks passed.
Before packaging, 18 representative SQL reads were replayed on a desktop build of the Expo SQLite
3.45.3 vendor source with matching values. This is not Android runtime testing.

Artifact 17223571530 expires 2026-12-23. Extracted APK size 76,341,467 bytes.
SHA-256 f89fadfa68880bc8b34f9f194fc049e9a2cd9a018293e21736863bc3689cadd3
matches CI. The archive passed CRC. The Android manifest declares package
com.avi.personalboard.transitpreview, version 0.1.0, min SDK 24, foreground location only.
The database in the APK matches the local output by SHA-256.
apksigner verified a v2 signature from the Android debug key. Never use this test key for production.
No physical device or emulator was used.

### Device checklist

- Verify installation beside Personal Board, RTL, font sizes, light and dark themes.
- Start in airplane mode. Search by city, line and station code. Check the SQLite asset loads.
- Use a weekday morning within the timetable. Test one direct trip and one same-stop change.
- Deny and grant foreground location independently, verify the fallback and distance ordering.
- Save and remove a favorite, reopen the preview. Verify no changes in the primary app.
