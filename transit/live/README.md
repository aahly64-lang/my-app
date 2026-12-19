# SIRI-SM staging adapter

This module is deliberately isolated from preview 0.9.0. No endpoint, mobile client token, vehicle observation or
operator credentials ship in that APK. The current Android views display schedules only.
[Provider registration](https://www.gov.il/he/pages/real_time_information_siri) and
[ICD SM 2.8](https://www.gov.il/BlobFolder/generalpage/real_time_information_siri/he/ICD_SM_28_32.pdf).

Run the synthetic tests with `python3 transit/tests/test_siri.py`. The provider-facing code requires the
operator-issued HTTPS URL ending in /2.8/xml in SIRI_SM_XML_URL and the key in SIRI_SM_KEY in a protected
server process. Do not commit values, send them to a mobile client or log outbound query strings. Never deploy
the WSGI object directly to the internet. It expects a private gateway with authorization and per-client
quota controls. The in-process bound on call frequency is a staging safeguard, not a shared rate limiter.

GET /v1/stop/{stop_code} takes no coordinates, account ID, address or other parameters. A response includes
the observation and expiry times, plus normalized visits. HTTP 503 means that there is no usable data.
An empty list never proves cancellation. The adapter requires recent offset-aware times. Its timeouts,
freshness threshold and short cache TTL are preliminary operating choices. Confirm them and the provider
quota before deployment. No raw vehicle IDs are exposed.

For route joins use the actual dated trip mapping from the operator. The suffix of a schedule trip can refer
to a timetable edition spanning many dates. Joining by the line number or suffix alone is unsafe.
Verify matching against licensed production samples for buses, rail, repeated stops and after-midnight service.
Then connect a separate prediction field in the client and re-check staleness at render time. The transfer
helper expects a confirmed onward departure forecast, not just an arrival at an intermediate or terminal stop.
No external requests occur during the tests. The wire contract, data availability, permissions and live operation
are still unverified.
