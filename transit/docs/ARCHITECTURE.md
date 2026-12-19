# Schedule data path

A Python preprocessing step downloads the official static schedule or accepts an offline archive.
It streams stop_times by contiguous trip, sorting only that trip by stop_sequence. It rejects split
trip groups, unknown schemas and frequency schedules. The output is a fresh SQLite file atomically
installed after quick_check. Only build inputs from the official source or trusted test fixtures.
No archive extraction to disk. No service keys.

Each run stores a GTFS trip ID, first arrival in seconds, a pattern ID and an integer bit set of
active service dates. Bit 0 corresponds to meta.firstDay. Weekly flags are applied by column name,
then calendar_dates exceptions. Keep all mask arithmetic inside SQLite or Python, never JS bitwise.
A pattern owns its direction-specific route, headsign and exact ordered visits including both arrival
and departure offsets, pickup and drop-off. Equal stop lists with different timings stay separate.
The compiled file can be rebuilt without touching personal data. The working database stays outside Git. One compressed, versioned test fixture supports offline CI.

Current contract is the MOT feed in Asia/Jerusalem, up to 62 dates and stop times under 48 hours.
Requests requiring notice are excluded. Out-of-order times or missing stops quarantine the whole trip.
Stop descriptions are parsed for the optional Hebrew city. Directly served location_type=1 stations
are valid in this feed. Review rejects and coverage before distributing a new snapshot.

The TypeScript reader uses bound SQLite parameters through getAllAsync. It works on Expo and
in tests on node:sqlite. Each query expands only the relevant service days and includes night
trips from the preceding day. Time is based on noon minus twelve hours in Asia/Jerusalem.
Search is normalized Hebrew and Latin text, not address geocoding. GPS distances are radial.

The bounded planner joins visits and calendar-valid runs, excluding same-route connections,
request-only services, and transfers on a first pattern already serving the destination.
It considers up to 100 one-transfer candidates, consolidates duplicate run pairs and removes
changes dominated by a direct ride. Return at most 12 options ordered by scheduled arrival.
No guarantee of optimality, transfer accessibility, disruption coverage, or actual operation.

TransitPane receives a read-only Reader. Expo SQLite and its asset import live only in preview/index.js.
tools/preview.py assembles a clean Expo project outside the checkout, copying the app's theme and compiler settings.
The packaged asset uses a content-derived database filename. Production refresh will need retirement
of old snapshots. Favorites retain stop ID + code locally. Location is requested only on explicit tap.
No location is sent to a transit server. Native location providers depend on device settings.

## Preview rail and walking extensions

The preview stages its own copy of the GTFS database. The prepared data maps numeric
Israel Railways headsigns into route numbers for this feed and uses the final call as the
direction. A missing light rail headsign also uses the final call. Numeric platform labels
are station attributes, not real-time assignments. The staged file hash controls the Android
SQLite database name. A fresh copy replaces stale preview data when upgrading from 0.3.0.
AsyncStorage favorites are still associated with the original stop IDs and stop codes.

The offline walks table is separate from the timetable. See tests/fixtures/README.md for
source, licence, schema and regeneration. The generator builds a graph of mapped
pedestrian ways and shared ways with explicit pedestrian access. It rejects selected
barriers, restricted access, directional foot travel and indoor links. Bounded Dijkstra
search uses nearby graph vertices (at most 45 m from a stop or mapped approach point).
Its endpoints are approximations, not verified access points. Unmapped walking links
get no path duration. The direct and one-change planners check boarding lead times,
with extra transfer time for terminal interiors and national rail. A slow pace increases
the estimated time. The no-walk setting excludes alternate stops and walking transfers,
but a transfer inside the same station may still involve crossing a platform or stairs.

The planner has a maximum of one change. It checks selected stops, then nearby direct
rides, then nearby transfer options. Selecting a railway stop restricts that end's
nearby suggestions to the same railway type. The other end can still be a bus stop.
The Google Maps URL contains just two public stop coordinates and walking mode.
Only an explicit tap launches the link. No position or account information is added.
External directions can use a different entrance or path from the local estimate.
No directions inside the station are computed. Do not infer that a transfer is accessible.

## Rail planning and stop times in 0.5.0

The route-level rail selector is independent of the stop search filter. Regular
search retains the preceding one-transfer behavior. Rail planning builds service-day
events for the two endpoints, looks up candidate rail platforms and checks transfers
to a scheduled train, light rail or Carmelit service. Either side can be a direct
boarding or an additional vehicle. Both feeder legs must fit the selected train.
The rail slice must be strictly ordered on a single trip and service date. The
optional national or urban filter applies to that slice. Direct-only suppresses
the two feeder legs. No-walk excludes transfers between distinct platform IDs.

The six-hour arrival horizon, 300 m nearby stop radius, transfer buffers, 45-minute
maximum connection and endpoint caps still apply. Return up to six suggestions.
An earlier bus-only itinerary cannot suppress rail results. The bounded search
can miss alternatives and does not certify the feasibility of a walk.
Per-stop times are computed from the exact selected departure and its pattern
offset, including trips that cross midnight. For a route lookup, actual runs
on the chosen local date provide the candidate timings. A day with no scheduled
service does not borrow times from another day.

## Combined results and one-time origin in 0.6.0

The default search runs the conventional and rail queries independently. A rail preview
prefers a national railway journey when available. The expanded rail list is ordered by
scheduled arrival. It reserves representation for both national and urban rail where
possible. Identical first and onward trips are suppressed in the conventional list.
An explicit later search probes overlapping six-hour windows in three-hour steps,
up to 36 hours from the selected time. It respects the original filters and schedule
range. It can miss a connection and does not guarantee the first possible departure.

The current origin uses a foreground fix requested only by tapping the location
control. A virtual endpoint has no timetable calls. It is expanded to nearby boarding
platforms with a one-kilometre radial bound, reserving candidates for rail services.
Allow at least two minutes plus a walking allowance based on 1.35 times the radial
distance at the selected pace. Adjacent national rail also reserves ten minutes.
This heuristic does not establish walkability. Only radial distance is shown for
unknown paths. A reversal can put the virtual endpoint at the destination.
No precise location is written to favorites, analytics or persistent storage.
Opening external walking directions for a segment using this point sends its
coordinates to Google Maps only when the user taps that explicitly labelled link.

## Unified departure list in 0.7.0

This supersedes the arrival window, separate featured rail result and display caps
described above. All planning paths limit the first boarding to the half-open
interval starting at the selected instant and ending six hours later. Calendar
queries extend through the maximum visit offset per leg and up to 45 minutes per
transfer. Later rail search advances in six-hour increments up to 36 hours.

The conventional search tries exact platforms, then nearby direct journeys,
then nearby transfers. Rail search runs alongside it and retains the best
connection per train run. The UI normalizes both sources into itineraries with
explicit boarding and alighting points. The key includes each service, boarding
time and platform pair. Separate trains sharing feeders remain distinct.
A through service arriving at the same platform earlier can suppress a detour
from that same first vehicle. Query limits still apply in dense areas, including
1,200 transfer candidates, 4,000 nearby direct candidates and 1,800 endpoint
events per side. The planner can miss alternatives.

A single list sorts by first boarding, arrival, elapsed time, change count or
walking distance. Ties prefer earlier departures then earlier arrivals, fewer
changes, less walking and earlier connections. There is no preference by mode.
Elapsed time includes waits between services and excludes access and egress.
Unknown walking paths contribute straight-line distance for ordering. A total
walk time appears only when every walking segment has an estimate.

The list adds twelve items per tap. An individual card expands into a timeline
and each walking section can be opened independently. Sorting uses existing rows.
A change of origin, destination, time or filters requests a fresh result. A new
clock tick retains visible results during refresh and hides past departures.

## Addendum superseding the initial preview design for 0.8 and 0.9

The Android preview can now compile the ministry ZIP locally on a separate executor. An Expo config plugin
registers a preview-only package. No root application or production build changes are needed. A native
timetable worker downloads only the official HTTPS URL without redirects into private temporary storage,
hashes the archive for duplicate detection and parses bounded GTFS text streams. It uses a rolling
calendar bitmask, shares repeated stop patterns and writes to a distinct SQLite file. The mobile schema
is generated from the importer tables at staging. Link reuse requires unchanged codes and coordinates.
ZIP digest comparison is for identity, not a provider signature. Integrity, date and minimum-coverage checks
precede the atomic rename. Only then does the worker select the new file for next launch and remember the
previous name. No active database is overwritten. The bundled schedule is a fallback. Offline searches do
not require a provider account. Reopening a newer valid snapshot and all cancellation or crash paths need
testing on a real device. No background scheduling service is installed.

Departure and arrive-by searches merge exact and nearby options. Displayed times include walking estimates
and boarding reserves. The optional bus bridge intersects reachable transfer stops and applies a budget
on the number of intermediate candidates. The six-hour arrive-by interval is bounded and is not a proof
of the optimal or last route. The evening return check uses overlapping windows ending at local midnight.
The route summary contains the detailed service timetable as well as the separate walking estimate.
Street tiles, system geocoding, location tracking, scheduled notifications, and calendar sharing are opt-in.
Web maps may see the viewport, the device geocoder receives the address, and sharing a calendar file
discloses the selected stops and times to the app chosen by the user. The preview neither reads a personal
calendar nor connects to the production data store. See live/README.md for the server-only adapter.
