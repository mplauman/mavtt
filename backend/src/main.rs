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

    let listener = TcpListener::bind((Ipv4Addr::UNSPECIFIED, port)).await?;
    println!(
        "listening on {}, serving {static_dir}",
        listener.local_addr()?
    );

    let (app, shutdown) = mavtt::app(static_dir);
    axum::serve(listener, app)
        .with_graceful_shutdown(async move {
            shutdown_signal().await;
            shutdown.close_connections();
        })
        .await
}

/// Resolves on Ctrl+C or SIGTERM, so `docker stop` shuts down promptly.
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
