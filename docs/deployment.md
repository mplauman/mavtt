# Deployment

`mavtt` is a single-container application built from
[the Dockerfile](../Dockerfile) and published to `ghcr.io` (`linux/amd64`) by
[the release workflow](../.github/workflows/release.yml).

## Container contract

| Setting                  | Default       |
| ------------------------ | ------------- |
| `PORT`                   | `8080`        |
| `STATIC_DIR`             | `/app/static` |
| `DATA_DIR`               | `/data`       |
| `MODELS_DIR`             | `/models`     |
| `WS_IDLE_TIMEOUT`        | `15m`         |
| `WS_CHAOS_DROP_INTERVAL` | `30m`         |
| User                     | `root` (`0:0`) |

No database, external services, or secrets are required. `MODELS_DIR` is
optional; see [Models](#models) for the bundle layout.

`WS_IDLE_TIMEOUT` closes inactive `/api/ws` connections with close code `4000`
(`"idle"`), and `WS_CHAOS_DROP_INTERVAL` periodically drops connections with a
normal close so client reconnects stay exercised. When set, both require a
positive human-readable duration (`15m`, `60s`, `500ms`, `1h 30m`).

## Models

`MODELS_DIR` is an optional directory for ML model bundles, disabled cleanly
when missing or empty.

- **Layout:** Versioned bundles live under `<contract>/<YYYYMMDD>/`; see
  [decision](decisions/2026-12-21-grid-estimation.md)
  - Each directory holds the model file and an optional config/metrics sidecar
- **Discovery:** The backend loads the newest 8-digit `YYYYMMDD` directory for
  its contract at startup

## Kubernetes requirements

- **Single replica:** Run a `StatefulSet` with `replicas: 1` (or a `Deployment`
  with `strategy.type: Recreate`)
  - Scaling to multiple replicas is not supported; see [deployment shape](decisions/2026-12-12-deployment-shape-revised.md)
  - Run separate instances if you need multiple rooms
- **Probes and shutdown:** Handles `SIGTERM` to save state and exit gracefully
  ([main.rs](../backend/src/main.rs))
  - Liveness: `GET /healthz` returns `200` while the server is running
  - Readiness: `GET /readyz` returns `200` when ready and `503` while shutting
    down
  - Metrics: `GET /metrics` exposes OpenTelemetry metrics in Prometheus text
    format on port `8080` (block `/metrics` at your Ingress or Gateway if you do
    not want it publicly reachable)
- **Networking:** Expose port `8080` with a `ClusterIP` `Service`; any Ingress,
  Gateway, or tunnel in front of it must allow WebSocket upgrades (`/api/ws` on
  the same origin)

## Minimal manifest

Adapt the namespace, image owner/tag, and `storageClassName` for your cluster or Terraform configuration:

```yaml
apiVersion: apps/v1
kind: StatefulSet
metadata:
  name: mavtt
spec:
  serviceName: mavtt
  replicas: 1
  selector:
    matchLabels:
      app: mavtt
  template:
    metadata:
      labels:
        app: mavtt
    spec:
      containers:
        - name: mavtt
          image: ghcr.io/<owner>/mavtt:0.1
          ports:
            - name: http
              containerPort: 8080
          volumeMounts:
            - name: data
              mountPath: /data
          readinessProbe:
            httpGet:
              path: /readyz
              port: http
          livenessProbe:
            httpGet:
              path: /healthz
              port: http
  volumeClaimTemplates:
    - metadata:
        name: data
      spec:
        accessModes: ["ReadWriteOnce"]
        resources:
          requests:
            storage: 5Gi
---
apiVersion: v1
kind: Service
metadata:
  name: mavtt
spec:
  selector:
    app: mavtt
  ports:
    - name: http
      port: 8080
      targetPort: http
```
