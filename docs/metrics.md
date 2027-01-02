# Metrics

`GET /metrics` on port `8080` exposes Prometheus metrics for checking server
health and performance on demand—either locally during `make dev` or scraped
from Kubernetes.

## Scraping

- **Local (`make dev`):** `curl http://localhost:8080/metrics`
- **Kubernetes:** point Prometheus or a `ServiceMonitor` at port `8080`, path
  `/metrics` (see [deployment](deployment.md) for keeping `/metrics` off public
  routes)

## Available metrics

| Metric | Type | Labels | What it tells you |
| --- | --- | --- | --- |
| `http_server_request_count_total` | Counter | `http_request_method`, `http_route`, `http_response_status_code` | Request volume and error rates by endpoint (`/*` for static files) |
| `http_server_request_duration_seconds` | Histogram | `http_request_method`, `http_route`, `http_response_status_code` | Endpoint latency |
| `mavtt_ws_connections` | Gauge | — | Currently open WebSocket connections |
| `mavtt_ws_messages_in_total` | Counter | `message_type` | Client actions arriving over WebSockets |
| `mavtt_ws_messages_out_total` | Counter | `message_type` | Updates broadcast to clients |
| `mavtt_ws_lagged_total` | Counter | — | Slow clients that fell behind and needed a full snapshot resync |
| `mavtt_ws_idle_closes_total` | Counter | — | WebSocket connections closed due to inactivity (`4000` / `"idle"`) |
| `mavtt_room_scenes`, `mavtt_room_maps`, `mavtt_room_tokens`, `mavtt_room_players` | Gauge | — | Current room size and active players |
| `mavtt_room_save_duration_seconds` | Histogram | — | How long saving room state to disk takes |
| `mavtt_room_save_errors_total` | Counter | — | Failed room saves |
| `mavtt_image_upload_size_bytes` | Histogram | `kind` (`map`, `token`) | Uploaded image sizes |
| `mavtt_thumb_requests_total` | Counter | `kind`, `cache` (`hit`, `miss`, `fallback`) | Thumbnail cache hits vs. on-demand generation |
| `mavtt_thumb_generate_duration_seconds` | Histogram | `kind` | Time spent resizing thumbnails |
| `mavtt_grid_estimate_duration_seconds` | Histogram | `outcome` (`estimated`, `skipped`, `disabled`) | Time spent auto-aligning uploaded maps |
