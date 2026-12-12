mod db;
mod models;
mod routes;
mod snapshot;

use axum::http::{header, HeaderName, Method};
use std::path::Path;
use tower_http::cors::{Any, CorsLayer};
use tower_http::services::ServeDir;

#[tokio::main]
async fn main() {
    let db_path = std::env::var("DATABASE_PATH").unwrap_or_else(|_| "studio.db".to_string());
    let db = db::Db::open(&db_path).expect("failed to initialize SQLite database");

    let cors = CorsLayer::new()
        .allow_origin(Any)
        .allow_methods([Method::GET, Method::POST, Method::PUT, Method::OPTIONS])
        .allow_headers([
            header::CONTENT_TYPE,
            header::AUTHORIZATION,
            HeaderName::from_static("x-studio-user"),
        ]);

    let mut app = routes::api_router(db)
        .layer(axum::extract::DefaultBodyLimit::max(20 * 1024 * 1024))
        .layer(cors);

    // If built frontend assets exist in ../dist, serve them directly from the Rust server too
    if Path::new("../dist").exists() {
        app = app.fallback_service(ServeDir::new("../dist"));
    }

    let port = std::env::var("PORT").unwrap_or_else(|_| "8080".to_string());
    let addr = format!("0.0.0.0:{port}");
    println!("Veeva Product Studio server listening on http://{addr}");

    let listener = tokio::net::TcpListener::bind(&addr).await.unwrap();
    axum::serve(listener, app).await.unwrap();
}
