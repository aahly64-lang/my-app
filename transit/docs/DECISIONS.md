# Decisions

- Start from main 12fc813e (1.50.0). Changes are in transit/ and its separate, branch-specific preview workflow. No production workflow dispatch.
- Compile once off-device, query locally. The national feed has enough repeated trip timings to
  make offline SQLite practical. No paid server, account upgrade or cloud GPS needed for this stage.
- Separate schedule data from user favorites. Do not bundle the national CSVs in Metro or commit working databases. Keep one verified compressed fixture for offline test builds.
- Prefer reproducible test cases over visual mock times. Never present schedule data as live predictions.
- Existing SDK 52 supports expo-sqlite 15.1.x. Keep native dependency changes in a sandbox until integration.

The existing Build APK action publishes the latest release even when dispatched manually.
Use the separate transit-preview workflow only. Its permissions are read only on repository
contents. It responds to changes to its own workflow file or transit/preview/app.json on feature/smart-transit and uploads
a short-lived test artifact, without publishing a release. Other code pushes do not trigger it.
