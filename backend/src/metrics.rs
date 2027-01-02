use std::{
    sync::{Arc, Weak},
    time::Duration,
};

use opentelemetry::{
    KeyValue,
    metrics::{Counter, Histogram, Meter, MeterProvider as _, UpDownCounter},
};
use opentelemetry_sdk::{Resource, error::OTelSdkError, metrics::SdkMeterProvider};
use prometheus::{Encoder, Registry, TextEncoder};

use crate::room::Room;

/// Instance-scoped OpenTelemetry metrics backed by a Prometheus pull registry.
#[derive(Clone)]
pub struct Metrics {
    inner: Arc<MetricsInner>,
}

struct MetricsInner {
    registry: Registry,
    provider: SdkMeterProvider,
    meter: Meter,
    http_requests: Counter<u64>,
    http_request_duration: Histogram<f64>,
    ws_connections: UpDownCounter<i64>,
    ws_messages_in: Counter<u64>,
    ws_messages_out: Counter<u64>,
    ws_lagged: Counter<u64>,
    ws_idle_closes: Counter<u64>,
    room_save_duration: Histogram<f64>,
    room_save_errors: Counter<u64>,
    image_upload_bytes: Histogram<u64>,
    thumb_requests: Counter<u64>,
    thumb_generate_duration: Histogram<f64>,
    grid_estimate_duration: Histogram<f64>,
}

impl Metrics {
    /// Creates an isolated `SdkMeterProvider` and `prometheus::Registry`.
    pub fn new() -> Result<Self, OTelSdkError> {
        let registry = Registry::new();
        let exporter = opentelemetry_prometheus::exporter()
            .with_registry(registry.clone())
            .build()?;
        let resource = Resource::builder().with_service_name("mavtt").build();
        let provider = SdkMeterProvider::builder()
            .with_resource(resource)
            .with_reader(exporter)
            .build();
        let meter = provider.meter("mavtt");

        let http_requests = meter
            .u64_counter("http.server.request.count")
            .with_description("Total HTTP requests handled")
            .build();
        let http_request_duration = meter
            .f64_histogram("http.server.request.duration")
            .with_description("HTTP request duration")
            .with_unit("s")
            .build();
        let ws_connections = meter
            .i64_up_down_counter("mavtt.ws.connections")
            .with_description("Active WebSocket connections")
            .build();
        let ws_messages_in = meter
            .u64_counter("mavtt.ws.messages.in")
            .with_description("Inbound WebSocket protobuf messages")
            .build();
        let ws_messages_out = meter
            .u64_counter("mavtt.ws.messages.out")
            .with_description("Outbound WebSocket protobuf messages")
            .build();
        let ws_lagged = meter
            .u64_counter("mavtt.ws.lagged")
            .with_description("WebSocket broadcast lag resyncs")
            .build();
        let ws_idle_closes = meter
            .u64_counter("mavtt.ws.idle.closes")
            .with_description("WebSocket connections closed due to inactivity")
            .build();
        let room_save_duration = meter
            .f64_histogram("mavtt.room.save.duration")
            .with_description("Room persistence save duration")
            .with_unit("s")
            .build();
        let room_save_errors = meter
            .u64_counter("mavtt.room.save.errors")
            .with_description("Room persistence save errors")
            .build();
        let image_upload_bytes = meter
            .u64_histogram("mavtt.image.upload.size")
            .with_description("Uploaded image payload size")
            .with_unit("By")
            .build();
        let thumb_requests = meter
            .u64_counter("mavtt.thumb.requests")
            .with_description("Thumbnail serve requests by cache outcome")
            .build();
        let thumb_generate_duration = meter
            .f64_histogram("mavtt.thumb.generate.duration")
            .with_description("Thumbnail generation duration")
            .with_unit("s")
            .build();
        let grid_estimate_duration = meter
            .f64_histogram("mavtt.grid.estimate.duration")
            .with_description("ONNX grid estimation duration")
            .with_unit("s")
            .build();

        Ok(Self {
            inner: Arc::new(MetricsInner {
                registry,
                provider,
                meter,
                http_requests,
                http_request_duration,
                ws_connections,
                ws_messages_in,
                ws_messages_out,
                ws_lagged,
                ws_idle_closes,
                room_save_duration,
                room_save_errors,
                image_upload_bytes,
                thumb_requests,
                thumb_generate_duration,
                grid_estimate_duration,
            }),
        })
    }

    /// Registers observable room-state gauges backed by a weak `Room` reference.
    pub fn register_room_gauges(&self, room: Weak<Room>) {
        let scenes_room = room.clone();
        let _scenes = self
            .inner
            .meter
            .u64_observable_gauge("mavtt.room.scenes")
            .with_description("Number of scenes in the room")
            .with_callback(move |observer| {
                if let Some(room) = scenes_room.upgrade() {
                    observer.observe(room.stats().scenes, &[]);
                }
            })
            .build();

        let maps_room = room.clone();
        let _maps = self
            .inner
            .meter
            .u64_observable_gauge("mavtt.room.maps")
            .with_description("Number of maps in the room")
            .with_callback(move |observer| {
                if let Some(room) = maps_room.upgrade() {
                    observer.observe(room.stats().maps, &[]);
                }
            })
            .build();

        let tokens_room = room.clone();
        let _tokens = self
            .inner
            .meter
            .u64_observable_gauge("mavtt.room.tokens")
            .with_description("Number of tokens in the room library")
            .with_callback(move |observer| {
                if let Some(room) = tokens_room.upgrade() {
                    observer.observe(room.stats().tokens, &[]);
                }
            })
            .build();

        let _players = self
            .inner
            .meter
            .u64_observable_gauge("mavtt.room.players")
            .with_description("Number of connected players in the room")
            .with_callback(move |observer| {
                if let Some(room) = room.upgrade() {
                    observer.observe(room.stats().players, &[]);
                }
            })
            .build();
    }

    /// Encodes all collected metrics in Prometheus text exposition format.
    pub fn render_prometheus(&self) -> Result<String, String> {
        let families = self.inner.registry.gather();
        let mut buf = Vec::new();
        TextEncoder::new()
            .encode(&families, &mut buf)
            .map_err(|e| e.to_string())?;
        String::from_utf8(buf).map_err(|e| e.to_string())
    }

    pub fn shutdown(&self) {
        let _ = self.inner.provider.shutdown();
    }

    pub fn record_http(&self, method: &str, route: &str, status: u16, elapsed: Duration) {
        let attrs = [
            KeyValue::new("http.request.method", method.to_owned()),
            KeyValue::new("http.route", route.to_owned()),
            KeyValue::new("http.response.status_code", i64::from(status)),
        ];
        self.inner.http_requests.add(1, &attrs);
        self.inner
            .http_request_duration
            .record(elapsed.as_secs_f64(), &attrs);
    }

    pub fn ws_connected(&self) {
        self.inner.ws_connections.add(1, &[]);
    }

    pub fn ws_disconnected(&self) {
        self.inner.ws_connections.add(-1, &[]);
    }

    pub fn record_ws_in(&self, message_type: &'static str) {
        self.inner
            .ws_messages_in
            .add(1, &[KeyValue::new("message_type", message_type)]);
    }

    pub fn record_ws_out(&self, message_type: &'static str) {
        self.inner
            .ws_messages_out
            .add(1, &[KeyValue::new("message_type", message_type)]);
    }

    pub fn record_ws_lagged(&self) {
        self.inner.ws_lagged.add(1, &[]);
    }

    pub fn record_ws_idle_close(&self) {
        self.inner.ws_idle_closes.add(1, &[]);
    }

    pub fn record_room_save(&self, elapsed: Duration, ok: bool) {
        self.inner
            .room_save_duration
            .record(elapsed.as_secs_f64(), &[]);
        if !ok {
            self.inner.room_save_errors.add(1, &[]);
        }
    }

    pub fn record_image_upload(&self, kind: &'static str, bytes: usize) {
        self.inner
            .image_upload_bytes
            .record(bytes as u64, &[KeyValue::new("kind", kind)]);
    }

    pub fn record_thumb_request(&self, kind: &'static str, cache: &'static str) {
        self.inner.thumb_requests.add(
            1,
            &[KeyValue::new("kind", kind), KeyValue::new("cache", cache)],
        );
    }

    pub fn record_thumb_generate(&self, kind: &'static str, elapsed: Duration) {
        self.inner
            .thumb_generate_duration
            .record(elapsed.as_secs_f64(), &[KeyValue::new("kind", kind)]);
    }

    pub fn record_grid_estimate(&self, outcome: &'static str, elapsed: Duration) {
        self.inner
            .grid_estimate_duration
            .record(elapsed.as_secs_f64(), &[KeyValue::new("outcome", outcome)]);
    }
}
