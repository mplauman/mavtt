# Deployment

`mavtt` is a single-container application built from
[the Dockerfile](../Dockerfile) and published to `ghcr.io` (`linux/amd64`) by
[the release workflow](../.github/workflows/release.yml).

## Container contract

| Setting      | Default                   |
| ------------ | ------------------------- |
| `PORT`       | `8080`                    |
| `STATIC_DIR` | `/app/static`             |
| `DATA_DIR`   | `/data`                   |
| User         | `nonroot` (`65532:65532`) |

No database, external services, or secrets are required.

## Kubernetes requirements

- **Single replica:** Run a `StatefulSet` with `replicas: 1` (or a `Deployment`
  with `strategy.type: Recreate`)
  - Scaling to multiple replicas is not supported; see [deployment shape](decisions/2026-12-12-deployment-shape-revised.md)
  - Run separate instances if you need multiple rooms
- **Volume permissions:** Set `securityContext.fsGroup: 65532` on the pod
- **Probes and shutdown:** Handles `SIGTERM` to save state and exit gracefully
  ([main.rs](../backend/src/main.rs))
  - Liveness: `GET /healthz` returns `200` while the server is running
  - Readiness: `GET /readyz` returns `200` when ready and `503` while shutting
    down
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
      securityContext:
        fsGroup: 65532 # Matches distroless nonroot UID/GID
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
