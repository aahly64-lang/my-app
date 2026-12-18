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
The compiled file can be rebuilt without touching personal data. It is deliberately absent from Git.

Current contract is the MOT feed in Asia/Jerusalem, up to 62 dates and stop times under 48 hours.
Requests requiring notice are excluded. Out-of-order times or missing stops quarantine the whole trip.
Stop descriptions are parsed for the optional Hebrew city. Directly served location_type=1 stations
are valid in this feed. Review rejects and coverage before distributing a new snapshot.
