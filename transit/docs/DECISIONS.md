# Decisions

- Start from main 12fc813e (1.50.0). Only transit/ changes. No production workflow dispatch.
- Compile once off-device, query locally. The national feed has enough repeated trip timings to
  make offline SQLite practical. No paid server, account upgrade or cloud GPS needed for this stage.
- Separate schedule data from user favorites. Do not bundle the national CSVs in Metro or commit the DB.
- Prefer reproducible test cases over visual mock times. Never present schedule data as live predictions.
- Existing SDK 52 supports expo-sqlite 15.1.x. Keep native dependency changes in a sandbox until integration.
