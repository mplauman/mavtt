# Keep RUST_VERSION in step with backend/rust-toolchain.toml.
ARG RUST_VERSION=1.97.1
ARG NODE_VERSION=26

FROM rust:${RUST_VERSION}-slim-trixie AS rust
FROM node:${NODE_VERSION}-trixie-slim AS node
ENV NEXT_TELEMETRY_DISABLED=1

# Static export of the frontend. Both builds generate code from proto/.
FROM node AS frontend-build
WORKDIR /src/frontend
COPY frontend/package.json frontend/package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci
COPY proto/ ../proto/
COPY docs/controls.md ../docs/controls.md
COPY frontend/ ./
RUN --mount=type=cache,target=/src/frontend/.next/cache npm run build

# Release build of the backend.
FROM rust AS backend-build
WORKDIR /src/backend
COPY proto/ ../proto/
COPY backend/ ./
RUN --mount=type=cache,target=/usr/local/cargo/registry \
    --mount=type=cache,target=/src/backend/target \
    cargo build --release --locked && cp target/release/mavtt /mavtt
RUN mkdir /data

# Development tools: Rust and Node, run as a non-root user.
FROM rust AS dev
COPY --from=node /usr/local/bin/node /usr/local/bin/node
COPY --from=node /usr/local/lib/node_modules /usr/local/lib/node_modules
ARG DEV_UID=1000
ARG DEV_GID=1000
RUN ln -s ../lib/node_modules/npm/bin/npm-cli.js /usr/local/bin/npm \
    && ln -s ../lib/node_modules/npm/bin/npx-cli.js /usr/local/bin/npx \
    && rustup component add clippy rustfmt \
    && { getent group "${DEV_GID}" >/dev/null || groupadd --gid "${DEV_GID}" dev; } \
    && useradd --create-home --uid "${DEV_UID}" --gid "${DEV_GID}" dev \
    && mkdir -p "${CARGO_HOME}/registry" /workspace/backend/target /workspace/frontend/node_modules /workspace/frontend/.next /data \
    && chown -R "${DEV_UID}:${DEV_GID}" /workspace /data "${CARGO_HOME}" "${RUSTUP_HOME}"
ENV NEXT_TELEMETRY_DISABLED=1
USER dev
WORKDIR /workspace

# Production image. Last, so a plain `docker build .` produces it.
FROM gcr.io/distroless/cc-debian13 AS runtime
COPY --from=backend-build /mavtt /app/mavtt
COPY --from=frontend-build /src/frontend/out /app/static
COPY --from=backend-build /data /data
ENV PORT=8080 STATIC_DIR=/app/static DATA_DIR=/data
EXPOSE 8080
ENTRYPOINT ["/app/mavtt"]
