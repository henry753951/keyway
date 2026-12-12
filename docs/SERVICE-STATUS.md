# Service status

The service status page is optional. Set KEYWAY_MONITORING_JSON in the API's
private environment to an operator-controlled Prometheus base URL and target list.

```json
{"url":"http://prometheus.example.test:9090","targets":[{"id":"library","name":"Library backend","memberName":"Library"},{"id":"internal","name":"Internal service"}]}
```

Use a restricted read-only endpoint on the service network. Never expose it to the
browser. The blackbox scrape job must have job="keyway-probes" and a stable id per
target. Use unique IDs and a scrape interval below 120 seconds. Missing, non-finite
and stale success samples yield unknown. An unreachable metrics server yields an
unavailable response. No probes, DNS records or alerts are created by this setting.

Members see only explicitly provided memberName values and current state. Omit
memberName to hide a target. Administrators can view 24-hour, 7-day and 30-day
history, latency and incidents. Responses use separate in-process caches for the
two audiences. The API accepts a known id and a fixed range, never a query or URL.

## Alertmanager

Set a dedicated random `ALERTMANAGER_WEBHOOK_TOKEN` (32–256 printable ASCII
characters without spaces) in the API secret store. Leave it unset to disable
ingestion. Route only trusted Alertmanager traffic to
`POST /api/v1/internal/alerts` over a private network using TLS. Supply the token
as a Bearer credential from a secret file. Use version 4 JSON, enable
`send_resolved`, and limit batches to at most 200 alerts and 256 KiB. Keep group
keys stable and use a distinct fingerprint for each resource. Avoid secrets in
labels or annotations. No browser cookie or member API token authorizes delivery.

Administrators can list active warning and critical groups at
`GET /api/v1/admin/alerts/active`. Critical transitions create an inbox entry
for active administrators only, even when push is enabled. There is no alert
email or web push. Resolution updates the existing entry, and retries of the
same firing are ignored. Resolved state is retained for 30 days. Check the
source in Alertmanager when delivery is interrupted.
