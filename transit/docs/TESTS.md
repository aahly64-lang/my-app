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

## 0.2.0 departure selection and alternative platforms

The isolated screen uses Android's native date and 24-hour time dialogs in Asia/Jerusalem.
On commit d304b4d7 the importer, eight query tests, TypeScript checks, mounted screen smoke
test and Android JS export passed. Native dialogs were simulated. Checked cancellation, clearing
back to now, selecting before choosing both stops, minute precision and keeping the selected
time when changing destination. Locally replayed a direct-only journey between two unsuitable
platforms against the full schedule, including explicit acceptance of alternate stops,
moving the departure past a scheduled trip, and rolling over midnight. Checked time display with
the test machine outside the Israel time zone. Verify native Android dialogs on a real device.

The fallback only runs after no exact itinerary was found. It searches for direct rides between
nearby platforms and requires the user to select the proposed pair. The bounded search uses
up to 64 stops at each end, no more than 300m or one third of the trip distance, and up to
200 candidate departures. Distances are approximate straight-line distances. No pedestrian
routing, accessibility guarantee, time allowance to reach a platform or live data is implied.

[Preview build 50341071165](https://github.com/aahly64-lang/my-app/actions/runs/50341071165) passed.
Downloaded archive and APK matched their build digests. APK SHA-256
b1a17dcf135e193b24aa41b7dc72e175dd49fe5369be44c1b60feccefd66cac8.
Android package com.avi.personalboard.transitpreview, version 0.2.0, code 2.
Verified v2 signing certificate matches 0.1.0. Checked for native date/time picker classes in
the packaged DEX, and confirmed the bundled schedule digest. The device upgrade is untested.

## 0.3.0 inline search and one transfer between nearby stops

For 338e46b0, 3 Python tests, 9 query tests including the national snapshot, both
TypeScript checks, the mounted screen test and Android JS export passed locally.
The screen test simulates native controls. It covers tapping each endpoint, requesting
focus, choosing the next empty endpoint, rejecting duplicate stops, cancelling,
retaining time and swapping direction. Test the soft keyboard and scrolling on Android.

A separate local replay of the reported Sunday morning query went from zero results
to four suggestions. It included an exact final stop and an earlier nearby drop-off.
Checked direct-only suppression and recovery, editing both fields, opening the
second line and returning. Cross-checked two journeys against the original GTFS trip,
calendar and stop_times rows. All 13 SQL statement results matched Expo SQLite 3.45.3
with numeric arguments bound as doubles. In a local sample of 130 searches across
13 pairs and 10 times, 71 returned options. All 249 suggestions passed independent
checks for active service, chronological order, pickup, drop-off, distances, transfer
buffers and the six-hour horizon. These checks do not measure coverage or walkability.

The new fallback runs only after both the exact planner and nearby direct search return
no options and direct-only is off. Each side uses the selected stop plus up to 16 candidates
within 300 m or one third of the trip distance, whichever is smaller, and up to 1,800
timed events. The search allows 120 seconds plus one second per straight-line metre
before boarding at a different origin. The transfer minimum is five minutes at the same
stop or ten minutes plus one second per straight-line metre for gaps up to 300 m. The
maximum is 45 minutes. These are search heuristics, not verified walking times. Show
up to four distinct onward trips, keeping a match for the requested destination if
available among ranked candidates. Arrival refers to the displayed alighting stop.

[Preview build 50352988943](https://github.com/aahly64-lang/my-app/actions/runs/50352988943) passed.
Archive and APK digests verified against GitHub. APK SHA-256
79dc4a3694295c0d9220f33cc50473013502715a1cb4511589e3e09ee12ea28e.
Package com.avi.personalboard.transitpreview, version 0.3.0, code 3. Verified the
Android v2 test certificate matches 0.2.0, no new permissions, both ARM architectures,
the bundled database SHA-256 and the presence of the new inline search and transfer
strings in the packaged JS. No test on a physical phone or emulator for this version yet.

## 0.4.0 rail search, platforms and walking links

For 7ddba547, the 3 importer tests, 12 query tests including the national feed, both
TypeScript checks, Android JS export and the mounted screen test passed locally.
The screen test simulates native components and link opening. It covers mode selection,
train number search, a bus-to-rail itinerary, walking opt-out, pace changes, a rejected
map launch and correct coordinates on an explicit tap. The test did not contact Maps.

Locally compared 61 SQL statement results with Expo SQLite 3.45.3. Verified 7 services
against GTFS calendar, trips, stop_times and boarding rules, including Israel Railways,
Jerusalem and Gush Dan light rail, Haifa Carmelit and a two-bus interchange.
Replayed the reported transfer at regular and slower paces. Outdoor minutes increased
and remaining time decreased. Checked map URL coordinates and direct-only suppression.
The sample contains 17,094 pair estimates. This is sparse coverage. The outdoor estimate
stops at the mapped plaza for Jerusalem CBS. No doorway, interior, stairs to a specific
floor, security queue or platform walk was measured. Platform numbers must be checked
on site. Android installation, GPS, offline launch, actual map response and transfer
accessibility remain device and field tests.

[Preview build 50360494881](https://github.com/aahly64-lang/my-app/actions/runs/50360494881) succeeded.
APK SHA-256 8aac2d306aa8f2343fbf424591a0a791667011198d770ff480e57dd8945af479.
Bundled database SHA-256 fb06956cac7544670a419a3705980fa66f9307ffc19e78a070cc15cf7900cb5d.
The ZIP and APK matched their respective build digests. Verified package
com.avi.personalboard.transitpreview, version 0.4.0, code 4, matching v2 signing
certificate from 0.3.0, no new permissions, both ARM architectures and packaged strings.
Database quick_check succeeded and rows in all seven tables matched the local staged
data. Replayed rail and transfer cases with the extracted SQLite asset. A local sample
of 130 searches resulted in 231 suggestions across 65 searches, all passing the
service, timing, order, distance, pickup and alighting checks. This does not measure
completeness and is distinct from a device test.

## 0.5.0 rail alternatives in the journey planner

At e81213a5 all 3 Python importer tests, 14 query tests with national data,
TypeScript checks, mounted screen tests with native controls mocked and the
Android JS export passed. Added fixtures for two changes, first and last buses,
midnight overflow, pickup restrictions, a missed connection and inactive dates.
Verified 14 statements using the Expo SQLite 3.45.3 library. In 120 sampled
rail searches, 86 returned results. All 466 suggestions (889 legs) passed
independent checks of trip order, boarding, alighting, service dates, arrival
limit, transfer timing and endpoint radius. This sample measures consistency,
not itinerary completeness or real-world connections.

Replayed a bus-stop pair with both a faster bus-only option and a scheduled
rail alternative. Confirmed that changing the departure minute, switching
between urban and national rail, opening timed calls, returning, changing the
direct-only switch and restoring regular results worked in the mounted screen.
Cross-checked the two buses and two separate train runs with the original GTFS
calendar, trips and stop_times. Device and field validation remain open.

[Preview build 50392078643](https://github.com/aahly64-lang/my-app/actions/runs/50392078643) succeeded.
APK SHA-256 7d7288301bfb95d420b8264d15ca98cbe5a797acfbcb94b8f0ba01b3c994f730.
Database SHA-256 fb06956cac7544670a419a3705980fa66f9307ffc19e78a070cc15cf7900cb5d.
Verified APK version 0.5.0, code 5, unchanged preview package, permissions and v2 signer,
both ARM architectures, the bundled JS strings, the stored database and the archive
and package digests. Repeated the 120 searches and the mounted route replay against
the extracted SQLite database. This did not involve a physical device or emulator.

## 0.6.0 default rail results and foreground location

At 3702ac0a all three importer tests, fifteen query tests including the national
schedule, both TypeScript checks, mounted screen tests and the Android JS export
passed. Mocked location and map APIs checked explicit invocation, refusal, opening
the settings option, disabled location services, a successful fix, no stops in
range, manual fallback, reversal, an updated fix, cancellation, no changes to
stored favorites and no automatic launch of external directions.

With a simulated point near the reported origin, default results displayed a
national rail itinerary and the bus option together. The rail view also showed
an urban option. Confirmed changes in the selected time and direct-only filter.
A late Friday search returned no immediate rail connection and the later button
offered a Saturday itinerary without changing the original date or time.
Cross-checked three legs of that later itinerary against the GTFS source.
In 120 additional searches from simulated points, 85 yielded results. All 470
suggestions (912 legs) passed scheduling, distance, origin lead-time, boarding
and transfer checks. Fourteen captured SQL results matched Expo SQLite 3.45.3.
These checks do not validate device permissions, time to obtain a fix, physical
walking routes, or live vehicle operation.

[Preview build 50395379424](https://github.com/aahly64-lang/my-app/actions/runs/50395379424) passed.
APK SHA-256 a7362586a29420b70abdd02356d5d9a0e510267524167c7b57cc98d6c9c90c87.
Bundled database SHA-256 fb06956cac7544670a419a3705980fa66f9307ffc19e78a070cc15cf7900cb5d.
Verified code 6, version 0.6.0, package name, both ARM architectures, expected
interface strings, v2 signer matching 0.5.0, unchanged permission set, no background
location permission, digest checks, SQLite integrity and table contents.
Repeated the 120 searches and the mounted screen replay on the extracted asset.

## 0.7.0 unified itineraries

Commit 7062a15d passed three importer tests, 17 query tests on fixture and national
data, parent and standalone type checks, a mounted screen test and Expo Android export.
Boundary tests exercise a departure one second before the cutoff, exclusion at the
cutoff and later transfers across midnight. Distinct services using the same
platforms remain available. Five sort orders and duplicate removal are covered.

The mounted screen test checks compact endpoint edits, cancellation, reversing a
trip, date and time retention, GPS permission states, loading additional results,
all five sorts, rail filters, timetables and independent walking details. The
external map link requires user action. Location, the picker and platform APIs
are stubbed for this test.

The web rendering of the React Native components used the real schedule and
local fonts. Four full compact cards fit at 320, 360 and 420 by 800 CSS pixels
for the test case. Reviewed the light and dark themes, dropdowns, transfer details
and walking controls. At 320 px a long stop name is ellipsized in the compact
header. The full name is available in the editor and accessibility label.
Physical Android rendering, GPS and installation remain unverified.

[Preview build 50447490511](https://github.com/aahly64-lang/my-app/actions/runs/50447490511) passed.
APK SHA-256 d365b6e183186234c5e39044b9ff4a7704e09f0124ad200f762aa7ea7a811c77.
Bundled database SHA-256 fb06956cac7544670a419a3705980fa66f9307ffc19e78a070cc15cf7900cb5d.
Verified code 7, version 0.7.0, both ARM architectures, Android package name,
v2 signer matching 0.6.0, unchanged permission set, expected UI strings, archive
and APK digests, SQLite quick check and contents of all seven database tables.

Repeated 240 scheduled searches on the extracted asset, half from simulated GPS
origins. 194 found results. Checked 23,540 returned itineraries and 54,155 legs
for ordering, service dates, valid boardings and alightings, time windows, walking
radii and transfer constraints. All 55 captured SQL results matched Expo SQLite
3.45.3. For a Sunday morning case, the screen replay showed 55 distinct cards,
including 13 different national trains. The 158 legs matched the source GTFS
calendar, pickup and drop-off rules, stop order and times. These checks do not
measure coverage, walkability or real-time vehicle operation.

## Preview 0.8.0 and 0.9.0, 2026-12-19

[Build 50451263767](https://github.com/aahly64-lang/my-app/actions/runs/50451263767) from 51297472
produced version 0.8.0, SHA-256 8b0ec96b838b97a838666dd0519ec3995a7f2652162894137b4ce79f1295d1d8.
Checked v2 test signer, package ID, version code, native architectures, archive and SQLite structure and
content. Notification-related permissions were introduced. The background location permission is blocked.
The initial search regression on the identical packaged snapshot ran 240 cases, half with simulated GPS.
It checked 23,812 options and 54,707 scheduled legs. 194 queries returned options. SQLite 3.45.3 from Expo
matched all 79 captured query results. This is not a measure of optimality or actual service.

Local 0.9.0 verification:
- Three Python importer tests, 22 Node router tests with CHECK_MOT=1, TypeScript and Android JS export passed.
- Mounted screen with mocked native bridges covered geocoding, travel tools, scheduled alerts, saved pairs,
  arrival filtering, manual confirmation, invalid update, opt-in automatic update and activating a new schedule.
- Native prebuild inserted the isolated Java package. The compiler was exercised with a JVM on the desktop.
  With the bundled GTFS source, the replay matched seven old SQLite tables except for intended extra stop search
  tokens. A deliberately broken ZIP was rejected. To repeat, run python3 transit/tests/test_mobile.py
  <GTFS-zip> <enriched-preview-database> <new-temporary-database> from the checkout with JDK 17+.
- A new HTTPS download of 150,485,591 bytes (SHA-256
  3da8b27d26f0f7c32ab696233aaabc897b83625f8c69621b7b7752b478b8a93d) covered 2026-12-19 to 2027-01-18.
  The Java compiler with a 160 MiB heap produced 277,342 active runs. An independent full Python import
  agreed on the six timetable tables including all visits, calendars and runs, except intentionally enriched
  search columns. The test applied 17,094 walking links for unchanged stops, using the old asset as reference.
  The real feed had 380 invalid-sequence or timing trips skipped. The original bundled schedule remains valid
  through January 17. No claim of a live vehicle position is made.
- Browser rendering proxy using React Native Web at widths 320, 360 and 420 showed cards, return choices,
  the local Leaflet diagram, and arrival mode. No street requests. Native permissions and OEM behavior untested.
- Five server adapter tests with synthetic input passed, including cache expiry, wrong-service rejection, lack of
  credentials, rate limiting, no vehicle identifiers, and transfer margins. No real SIRI requests performed.

Physical Android QA remains open for update, free space, recovery after interruption, actual worker performance,
push/notification reliability, map service, foreground fixes, walking estimates, addresses and calendar handlers.

The separately downloaded replacement schedule passed the December snapshot validation matrix
(`node transit/tests/arrival_matrix.mjs /path/to/prepared.db`). The 120 arrive-by checks returned
6,135 alternatives containing 13,256 legs. 74 searches had at least one match. Empty searches are
possible under date, transfer, walking and train constraints. The check verifies the returned rows,
not that every possible path was found. On both snapshots, Sunday Dec 20 arrival by 11:00 from
63542 to 57919 returned 24 alternatives including seven distinct national train runs.

[Build 50474654929](https://github.com/aahly64-lang/my-app/actions/runs/50474654929) passed at
1d06299a. Verified SHA-256 ee2f0fdbebc426903ce6185162810db44b7278d04f275901ca66ddff1274e959
against the build log, artifact digest a2545509727a25c25b81714ae831ca80ea870049fceffbcbdb006bd4ab0337a7,
version 0.9.0/code 9, same separate app ID, v2 test signer matching 0.7 and 0.8, identical permission
set to 0.8, both ARM ABIs, expected Hebrew strings, UpdatesPackage in DEX and all seven bundled tables.
79 saved SQL queries replayed using Expo SQLite 3.45.3 against the new APK asset and matched.
The packaged asset matched 0.8 byte-for-byte. The separate 120-case arrive-by matrix against this
snapshot checked 4,017 alternatives and 8,585 legs in 55 searches with results. The test days are
relative to firstDay, so this is a different mix of weekdays from the newer download.

### 0.10.0
- Native preview screen mock regression covers foreground permission denied, disabled location, valid accurate fix, stale/cancelled requests, native Google provider with mapType=standard and polyline children. Route geometry test validates encoded polyline, partial/invalid clipping, 277 sampled patterns (235 published geometry, 40 inferred rail, 2 schematic), one actual Jerusalem to Tel Aviv rail search and reversed validated pedestrian paths. No live device claims.
- 22 query tests, importer and fixture, native Java compiler replay of 289,484 trips, 288,126 shape mappings, 6,787 geometries and matching core timetable snapshot. Native update bridge still requires device testing.

### 0.11.0
- TypeScript, importer (3), national + fixture queries (22), staged tests (5) pass. The staged tests cover offline lookup, street-only and numbered suggestions, selecting and moving a map pin without GPS, feeder trips and final walking time in both directions, mock permission/provider stalls, timeout, native fallback, cancellation and stale/coarse location handling.
- The 120 arrive-by scenarios on the bundled schedule checked 4,017 itineraries and 8,585 vehicle legs. The Android provider and map are stubbed in tests. Verify real permission and fix behavior on physical devices before merging.

### 0.12.0

- Local importer tests (3), routing tests (22), staged tests (6), TypeScript, Android prebuild and Metro export passed. Android permission mocks cover pre-granted fine and coarse location, a lost dialog callback after a grant, a stalled dialog, rejection and the read-only diagnostic view. Diagnostic events contain step labels and relative times only.
- Checked opening, refreshing and closing the diagnostic view in a simulated layout at widths 320, 360 and 420. Real Android permission state, signal availability, installation and GPS reception still need device verification.

### 0.13.0

- Passed local TypeScript check, 3 importer tests, 22 query tests and 8 staged tests. Android prebuild and Metro export succeeded.
- Tested a delayed phone address while routing, dragging the pin, restoring the initial selection, confirming a correction and reversing direction. A late response for the old fix did not replace the corrected label. Verified station roles, walking estimates, location accuracy, Google map type and unchanged local storage. Tested device timeout, partial results, low accuracy, ambiguous streets and offline lookup against the bundled directory.
- Reviewed simulated right-to-left screens at 320, 360 and 420 pixels. The phone response, map and GPS were simulated. Actual address coverage, GPS reception and native tiles require Android testing.

### 0.18.0

- TypeScript and 12 staged tests passed. New tests cover the live client (shared cache, request limit, unknown stop, stale report, refusal and 429 waits), a late bus missing from the timetable list, cancellation, live time on a trip card and leg, fallback text, and the editor being the first visible element.
- All live answers are synthetic. curlbus.app answered HTTP 403 to the development environment. Real answers, the keyboard and the layout still need a physical phone.

### 0.19.0

- TypeScript, 12 staged screen tests and 24 query tests (CHECK_MOT=1) passed. New tests cover the estimator, a late bus that left the timetable list, a bus that already passed, the departures line and one card per route.
- LiveFeedCheck reads a small synthetic file in CI. Locally it also read real national files (about 6,700 usable vehicles).
- Backtest on 16 real files of 2026-12-22, about 07:12 to 07:30, comparing estimates with the recorded passing time. Within two minutes: 89% at 1-5 minutes ahead (timetable 33%), 63% at 5-10 (26%), 43% at 10-20 (21%). Median error 47, 91 and 142 seconds. Estimates lean early in the morning rush. One quarter hour of one weekday only.
- The native reader, layout and accuracy on a physical phone are not tested.

### 0.21.0

- 13 בדיקות מסך ו־24 בדיקות חיפוש עברו במחשב, כולל בדיקה חדשה למסך הפתיחה, טבלת המחירים והאזהרה על אוטובוס שלא מדווח.
- לא נבדק בטלפון: מסך הפתיחה, מיקום אוטומטי, מהירות וסוללה.

### 0.20.0

- TypeScript, 12 staged screen tests, 24 query tests (CHECK_MOT=1), LiveFeedCheck and TripWatchCheck passed. New cases: best-first order, hidden trips, automatic update rules, live companion, bus marker, and handing reminders to the follower.
- The Java and TypeScript estimators gave identical results on 4,002 cases taken from real vehicle reports of 2026-12-22.
- 39 random searches at 08:00: the median is 9 cards, and the first card was never later than the fastest trip.
- The foreground service, its notifications, the fallback alarm, the automatic download and the marker are not tested on a physical phone.

### 0.22.0

- 14 בדיקות מסך, 24 בדיקות חיפוש ו־TripWatchCheck עברו במחשב. הבדיקה החדשה כוללת את גובה השמש בירושלים בשלושה מועדים, כיווני נסיעה, תוכנית ב׳ כשהאוטובוס מאחר, מעבר אליה בליווי, והנסיעה האחרונה ביום שישי ובחזרה.
- 48 חיפושים לדוגמה בארבעה מועדים: חיפוש תוכנית ב׳ וחיפוש הנסיעה האחרונה לקחו במחשב עד כ־0.65 שנייה כל אחד.
- לא נבדק בטלפון: מהירות, תצוגה, והתראה על החלפה בסכנה עם תוכנית ב׳. הצד המוצל לא נבדק בנסיעה אמיתית.
