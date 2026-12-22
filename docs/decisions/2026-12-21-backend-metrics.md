# Backend metrics

Date: 2026-12-21
Status: Accepted

## Context

The backend needs lightweight observability for both local development
(`make dev`) and Kubernetes deployments without requiring an external
metrics collector or breaking the single-container, zero-external-services
contract ([deployment](2026-12-12-deployment-shape-revised.md)).

## Decision

- **OpenTelemetry SDK for instrumentation** (`opentelemetry` and
  `opentelemetry_sdk` with `default-features = false` and `metrics` enabled),
  keeping metric definitions vendor-neutral.
- **Prometheus pull exporter via `opentelemetry-prometheus` on port `8080`**
  (`GET /metrics`), returning Prometheus text exposition format from an
  instance-scoped `SdkMeterProvider` and `prometheus::Registry`.
- **No separate metrics port or OTLP push exporter for now.** An OTLP
  `MetricReader` can be added alongside the Prometheus reader later if push
  export is needed.

## Consequences

- Metrics can be scraped on-demand with `curl http://localhost:8080/metrics`
  or standard Kubernetes scrape annotations / `ServiceMonitor`s.
- Public Ingress or Gateway configurations should block `/metrics` if external
  access is undesirable.
- Per-instance `SdkMeterProvider` + `Registry` keeps in-process router tests
  isolated without global meter collisions.
