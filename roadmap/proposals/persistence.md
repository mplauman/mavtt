# VTT Persistence: Remaining Ideas

What's left of the persistence proposal once persistence shipped
([decision](../../docs/decisions/2026-12-18-persistence.md)).

## Object Storage for Images
* `/data/maps` and `/data/tokens` may be mounted separately via an S3 CSI/FUSE driver in Kubernetes without changing application logic.
* **Rejected:** mounting S3 FUSE/CSI across all of `/data`. Object storage lacks true POSIX atomic `rename()` semantics and turns periodic state flushes into high-latency HTTP calls. Only the image directories are S3-mount compatible.

## Query & Indexing Strategy
* Do not hydrate full asset catalogs into memory on startup or maintain secondary index tables initially.
* Execute on-demand table scans in `redb` for asset browsing/tag filtering. Add dedicated `redb` index tables (or `MultimapTable`) in the same `WriteTransaction` only when profiling shows scan latency bottlenecks.
