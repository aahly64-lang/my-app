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
