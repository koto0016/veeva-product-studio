use crate::db::Db;
use crate::models::{
    AddCommentPayload, ApprovePayload, E2ERunResult, PrototypeVersion, RequestReviewPayload,
    SaveProcessPayload, SignOffPayload, SnapshotPayload, SpecialistReview,
};
use crate::snapshot;
use axum::{
    extract::{Path, State},
    http::{HeaderMap, StatusCode},
    routing::{get, post, put},
    Json, Router,
};
use serde_json::{json, Value};

type ApiResult = Result<Json<Value>, (StatusCode, String)>;

fn internal<E: std::fmt::Display>(e: E) -> (StatusCode, String) {
    (StatusCode::INTERNAL_SERVER_ERROR, e.to_string())
}

fn actor(headers: &HeaderMap) -> String {
    headers
        .get("x-studio-user")
        .and_then(|v| v.to_str().ok())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("studio-user")
        .to_string()
}

fn require_feature(db: &Db, slug: &str) -> Result<(), (StatusCode, String)> {
    if db.feature_exists(slug).map_err(internal)? {
        Ok(())
    } else {
        Err((StatusCode::NOT_FOUND, format!("Unknown feature: {slug}")))
    }
}

pub fn api_router(db: Db) -> Router {
    Router::new()
        .route("/api/health", get(health))
        .route("/api/features", get(list_features))
        .route("/api/features/:slug/process", put(save_process))
        .route("/api/features/:slug/versions", post(save_version))
        .route("/api/features/:slug/comments", post(add_comment))
        .route("/api/features/:slug/reviews", post(request_review))
        .route("/api/features/:slug/reviews/signoff", post(sign_off))
        .route("/api/features/:slug/e2e", post(record_e2e))
        .route("/api/features/:slug/approve", post(approve))
        .route("/api/snapshot", post(snapshot_url))
        .with_state(db)
}

async fn health() -> Json<Value> {
    Json(json!({ "ok": true, "service": "veeva-product-studio" }))
}

async fn list_features(State(db): State<Db>) -> ApiResult {
    Ok(Json(json!(db.list_features().map_err(internal)?)))
}

async fn save_process(
    State(db): State<Db>,
    Path(slug): Path<String>,
    Json(p): Json<SaveProcessPayload>,
) -> ApiResult {
    if p.title.trim().is_empty() {
        return Err((StatusCode::BAD_REQUEST, "title is required".into()));
    }
    db.save_process(&slug, p.title.trim(), &p.process).map_err(internal)?;
    Ok(Json(json!({ "ok": true })))
}

async fn save_version(
    State(db): State<Db>,
    Path(slug): Path<String>,
    Json(v): Json<PrototypeVersion>,
) -> ApiResult {
    require_feature(&db, &slug)?;
    db.save_version(&slug, &v).map_err(internal)?;
    Ok(Json(json!(v)))
}

async fn add_comment(
    State(db): State<Db>,
    Path(slug): Path<String>,
    headers: HeaderMap,
    Json(p): Json<AddCommentPayload>,
) -> ApiResult {
    require_feature(&db, &slug)?;
    if p.body.trim().is_empty() {
        return Err((StatusCode::BAD_REQUEST, "body is required".into()));
    }
    let c = db
        .add_comment(&slug, p.version, &actor(&headers), &p.body, p.pin.as_ref(), p.is_system)
        .map_err(internal)?;
    Ok(Json(json!(c)))
}

async fn request_review(
    State(db): State<Db>,
    Path(slug): Path<String>,
    headers: HeaderMap,
    Json(p): Json<RequestReviewPayload>,
) -> ApiResult {
    require_feature(&db, &slug)?;
    let review = SpecialistReview {
        role: p.role,
        target: p.target,
        version: p.version,
        status: "pending".into(),
        requested_by: actor(&headers),
        assignee: p.assignee.filter(|a| !a.trim().is_empty()),
        note: p.note.trim().into(),
        signed_off_by: None,
    };
    db.request_review(&slug, &review).map_err(internal)?;
    Ok(Json(json!(review)))
}

async fn sign_off(
    State(db): State<Db>,
    Path(slug): Path<String>,
    headers: HeaderMap,
    Json(p): Json<SignOffPayload>,
) -> ApiResult {
    require_feature(&db, &slug)?;
    if !db
        .sign_off_review(&slug, &p.target, p.version, &p.role, &actor(&headers))
        .map_err(internal)?
    {
        return Err((StatusCode::NOT_FOUND, "Review not found".into()));
    }
    Ok(Json(json!({ "ok": true })))
}

async fn record_e2e(
    State(db): State<Db>,
    Path(slug): Path<String>,
    Json(res): Json<E2ERunResult>,
) -> ApiResult {
    require_feature(&db, &slug)?;
    db.record_e2e(&slug, &res).map_err(internal)?;
    Ok(Json(json!(res)))
}

async fn approve(
    State(db): State<Db>,
    Path(slug): Path<String>,
    headers: HeaderMap,
    Json(p): Json<ApprovePayload>,
) -> ApiResult {
    require_feature(&db, &slug)?;
    db.approve_version(&slug, p.version, &actor(&headers)).map_err(internal)?;
    Ok(Json(json!({ "ok": true })))
}

async fn snapshot_url(Json(p): Json<SnapshotPayload>) -> ApiResult {
    let data_url = snapshot::capture(&p.url)
        .await
        .map_err(|e| (StatusCode::BAD_REQUEST, e))?;
    Ok(Json(json!({ "dataUrl": data_url })))
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::body::Body;
    use axum::http::Request;
    use http_body_util::BodyExt;
    use tower::ServiceExt;

    async fn call(app: &Router, method: &str, uri: &str, body: Option<Value>, user: &str) -> (StatusCode, Value) {
        let mut req = Request::builder().method(method).uri(uri).header("x-studio-user", user);
        let body = match body {
            Some(b) => {
                req = req.header("content-type", "application/json");
                Body::from(b.to_string())
            }
            None => Body::empty(),
        };
        let res = app.clone().oneshot(req.body(body).unwrap()).await.unwrap();
        let status = res.status();
        let bytes = res.into_body().collect().await.unwrap().to_bytes();
        (status, serde_json::from_slice(&bytes).unwrap_or(Value::Null))
    }

    #[tokio::test]
    async fn seeded_feature_exposes_flattened_process_document() {
        let app = api_router(Db::open_in_memory().unwrap());
        let (status, list) = call(&app, "GET", "/api/features", None, "pm").await;
        assert_eq!(status, StatusCode::OK);
        let f = &list[0];
        assert_eq!(f["slug"], "quick-refund");
        assert_eq!(f["ceremony"], "feature");
        assert_eq!(f["onePager"]["headline"], "One-screen instant refunds");
        assert_eq!(f["specs"]["decisions"][1]["status"], "needs-pm");
        assert_eq!(f["versions"][0]["label"], "v1");
        assert!(f["versions"][0]["htmlContent"].as_str().unwrap().contains("Instant Refund Request"));
    }

    #[tokio::test]
    async fn idea_to_approval_lifecycle_persists() {
        let app = api_router(Db::open_in_memory().unwrap());

        // Idea -> one-pager -> specs saved as one process document
        let process = json!({
            "ceremony": "micro",
            "stage": "build",
            "idea": { "rawInput": "Make the button red", "references": [], "challenges": [] },
            "tests": []
        });
        let (s, _) = call(&app, "PUT", "/api/features/red-button/process",
            Some(json!({ "title": "Red button", "process": process })), "pm-carol").await;
        assert_eq!(s, StatusCode::OK);

        let version = json!({
            "version": 1, "label": "v1", "kind": "static-html", "title": "Red", "summary": "Red CTA",
            "createdAt": "2026-12-12T00:00:00Z", "author": "creator-alice", "htmlContent": "<h2>x</h2>"
        });
        assert_eq!(call(&app, "POST", "/api/features/red-button/versions", Some(version), "creator-alice").await.0, StatusCode::OK);

        let review = json!({ "target": "track:ux", "version": 1, "role": "Designer", "note": "Check contrast" });
        assert_eq!(call(&app, "POST", "/api/features/red-button/reviews", Some(review), "creator-alice").await.0, StatusCode::OK);
        let signoff = json!({ "target": "track:ux", "version": 1, "role": "Designer" });
        assert_eq!(call(&app, "POST", "/api/features/red-button/reviews/signoff", Some(signoff), "designer-dan").await.0, StatusCode::OK);

        assert_eq!(call(&app, "POST", "/api/features/red-button/approve", Some(json!({ "version": 1 })), "pm-carol").await.0, StatusCode::OK);

        let (_, list) = call(&app, "GET", "/api/features", None, "pm").await;
        let f = list.as_array().unwrap().iter().find(|f| f["slug"] == "red-button").unwrap();
        assert_eq!(f["stage"], "approved");
        assert_eq!(f["approvedBy"], "pm-carol");
        assert_eq!(f["reviews"][0]["status"], "signed-off");
        assert_eq!(f["reviews"][0]["signedOffBy"], "designer-dan");
        assert!(f["comments"].as_array().unwrap().len() >= 4);
    }

    #[tokio::test]
    async fn mutations_on_unknown_feature_return_404_and_snapshot_rejects_internal_urls() {
        let app = api_router(Db::open_in_memory().unwrap());
        let (s, _) = call(&app, "POST", "/api/features/nope/comments",
            Some(json!({ "version": 1, "body": "hi" })), "pm").await;
        assert_eq!(s, StatusCode::NOT_FOUND);
        let (s, _) = call(&app, "POST", "/api/snapshot", Some(json!({ "url": "http://127.0.0.1:8080" })), "pm").await;
        assert_eq!(s, StatusCode::BAD_REQUEST);
    }
}
