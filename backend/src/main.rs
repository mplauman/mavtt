use std::{env, io, net::Ipv4Addr};

use tokio::{net::TcpListener, signal};

#[tokio::main]
async fn main() -> io::Result<()> {
    let port: u16 = match env::var("PORT") {
        Ok(port) => port
            .parse()
            .map_err(|e| io::Error::new(io::ErrorKind::InvalidInput, format!("PORT: {e}")))?,
        Err(_) => 8080,
    };
    let static_dir = env::var("STATIC_DIR").unwrap_or_else(|_| "static".to_owned());
    let data_dir = env::var("DATA_DIR").unwrap_or_else(|_| "data".to_owned());
    let ws = mavtt::WsConfig {
        idle_timeout: mavtt::parse_duration_env("WS_IDLE_TIMEOUT", mavtt::DEFAULT_WS_IDLE_TIMEOUT)?,
        chaos_drop_interval: mavtt::parse_duration_env(
            "WS_CHAOS_DROP_INTERVAL",
            mavtt::DEFAULT_WS_CHAOS_DROP_INTERVAL,
        )?,
    };
    let (app, shutdown) =
        mavtt::app_with_config(&static_dir, &data_dir, mavtt::DEFAULT_LEAVE_GRACE, ws)
            .map_err(|e| io::Error::other(format!("opening {data_dir}: {e}")))?;

    let listener = TcpListener::bind((Ipv4Addr::UNSPECIFIED, port)).await?;
    println!(
        "listening on {}, serving {static_dir}, storing in {data_dir}",
        listener.local_addr()?
    );

    let closing = shutdown.clone();
    axum::serve(listener, app)
        .with_graceful_shutdown(async move {
            shutdown_signal().await;
            closing.close_connections();
        })
        .await?;
    tokio::task::spawn_blocking(move || shutdown.save())
        .await
        .map_err(io::Error::other)
}

async fn shutdown_signal() {
    let ctrl_c = async {
        let _ = signal::ctrl_c().await;
    };
    let terminate = async {
        match signal::unix::signal(signal::unix::SignalKind::terminate()) {
            Ok(mut sigterm) => {
                sigterm.recv().await;
            }
            Err(_) => std::future::pending().await,
        }
    };
    tokio::select! {
        () = ctrl_c => {}
        () = terminate => {}
    }
}
