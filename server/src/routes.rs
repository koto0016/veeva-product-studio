use crate::db::Db;
use crate::models::{
    ActorPayload, AddCommentPayload, ApprovePayload, E2ERunResult, PrototypeVersion,
    RequestReviewPayload, SaveBriefPayload, SignOffPayload,
};
use axum::{
    extract::{Path, State},
    http::{HeaderMap, StatusCode},
    routing::{get, post, put},
    Json, Router,
};
use serde_json::{json, Value};

fn actor_from_headers(headers: &HeaderMap, fallback: Option<&str>) -> String {
    headers
        .get("x-studio-user")
        .and_then(|v| v.to_str().ok())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .or(fallback)
        .unwrap_or("studio-user")
        .to_string()
}

pub fn api_router(db: Db) -> Router {
    Router::new()
        .route("/api/health", get(health))
        .route("/api/features", get(list_features))
        .route("/api/features/:slug/brief", put(save_brief))
        .route("/api/features/:slug/greenlight", post(greenlight))
        .route("/api/features/:slug/comments", post(add_comment))
        .route("/api/features/:slug/reviews", post(request_review))
        .route("/api/features/:slug/reviews/signoff", post(sign_off_review))
        .route("/api/features/:slug/e2e", post(record_e2e))
        .route("/api/features/:slug/versions", post(save_version))
        .route("/api/features/:slug/approve", post(approve_version))
        .with_state(db)
}

async fn health() -> Json<Value> {
    Json(json!({ "ok": true, "service": "veeva-product-studio" }))
}

async fn list_features(State(db): State<Db>) -> Result<Json<Value>, StatusCode> {
    let features = db
        .list_features()
        .map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?;
    Ok(Json(json!(features)))
}

async fn save_brief(
    State(db): State<Db>,
    Path(slug): Path<String>,
    Json(payload): Json<SaveBriefPayload>,
) -> Result<Json<Value>, StatusCode> {
    let feature = db
        .save_brief_and_plan(&slug, &payload.title, &payload.brief, payload.plan.as_ref())
        .map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?;
    Ok(Json(json!(feature)))
}

async fn greenlight(
    State(db): State<Db>,
    Path(slug): Path<String>,
    headers: HeaderMap,
    payload: Option<Json<ActorPayload>>,
) -> Result<Json<Value>, StatusCode> {
    let actor = actor_from_headers(
        &headers,
        payload.as_ref().and_then(|p| p.actor.as_deref()),
    );
    let feature = db
        .greenlight_plan(&slug, &actor)
        .map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?
        .ok_or(StatusCode::NOT_FOUND)?;
    Ok(Json(json!(feature)))
}

async fn add_comment(
    State(db): State<Db>,
    Path(slug): Path<String>,
    headers: HeaderMap,
    Json(payload): Json<AddCommentPayload>,
) -> Result<Json<Value>, StatusCode> {
    let author = actor_from_headers(&headers, payload.author.as_deref());
    let comment = db
        .add_comment(
            &slug,
            payload.version,
            &author,
            &payload.body,
            payload.pin.as_ref(),
            false,
        )
        .map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?;
    Ok(Json(json!(comment)))
}

async fn request_review(
    State(db): State<Db>,
    Path(slug): Path<String>,
    headers: HeaderMap,
    Json(payload): Json<RequestReviewPayload>,
) -> Result<Json<Value>, StatusCode> {
    let actor = actor_from_headers(&headers, payload.requested_by.as_deref());
    let review = db
        .request_review(
            &slug,
            &payload.target,
            payload.version,
            &payload.role,
            &payload.note,
            payload.assignee.as_deref(),
            &actor,
        )
        .map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?;
    Ok(Json(json!(review)))
}

async fn sign_off_review(
    State(db): State<Db>,
    Path(slug): Path<String>,
    headers: HeaderMap,
    Json(payload): Json<SignOffPayload>,
) -> Result<Json<Value>, StatusCode> {
    let actor = actor_from_headers(&headers, payload.signed_off_by.as_deref());
    let review = db
        .sign_off_review(&slug, &payload.target, payload.version, &payload.role, &actor)
        .map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?
        .ok_or(StatusCode::NOT_FOUND)?;
    Ok(Json(json!(review)))
}

async fn record_e2e(
    State(db): State<Db>,
    Path(slug): Path<String>,
    Json(payload): Json<E2ERunResult>,
) -> Result<Json<Value>, StatusCode> {
    db.record_e2e(&slug, &payload)
        .map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?;
    Ok(Json(json!(payload)))
}

async fn save_version(
    State(db): State<Db>,
    Path(slug): Path<String>,
    Json(payload): Json<PrototypeVersion>,
) -> Result<Json<Value>, StatusCode> {
    db.save_version(&slug, &payload)
        .map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?;
    Ok(Json(json!(payload)))
}

async fn approve_version(
    State(db): State<Db>,
    Path(slug): Path<String>,
    headers: HeaderMap,
    Json(payload): Json<ApprovePayload>,
) -> Result<Json<Value>, StatusCode> {
    let actor = actor_from_headers(&headers, payload.approved_by.as_deref());
    let feature = db
        .approve_version(&slug, payload.version, &actor)
        .map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?
        .ok_or(StatusCode::NOT_FOUND)?;
    Ok(Json(json!(feature)))
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::body::Body;
    use axum::http::Request;
    use http_body_util::BodyExt;
    use tower::ServiceExt;

    #[tokio::test]
    async fn full_production_lifecycle_persists_in_sqlite_without_github_issues() {
        let db = Db::open_in_memory().unwrap();
        let app = api_router(db);

        // 1. Seeded sample feature loads
        let res = app
            .clone()
            .oneshot(Request::builder().uri("/api/features").body(Body::empty()).unwrap())
            .await
            .unwrap();
        assert_eq!(res.status(), StatusCode::OK);
        let body = res.into_body().collect().await.unwrap().to_bytes();
        let list: Vec<Value> = serde_json::from_slice(&body).unwrap();
        assert_eq!(list[0]["slug"], "quick-refund");

        // 2. Request & sign off specialist review
        let req_review = json!({
            "target": "plan",
            "version": 1,
            "role": "Data PM",
            "note": "Confirm event names"
        });
        let res = app
            .clone()
            .oneshot(
                Request::builder()
                    .method("POST")
                    .uri("/api/features/quick-refund/reviews")
                    .header("content-type", "application/json")
                    .header("x-studio-user", "creator-alice")
                    .body(Body::from(req_review.to_string()))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(res.status(), StatusCode::OK);

        let signoff = json!({ "target": "plan", "version": 1, "role": "Data PM" });
        let res = app
            .clone()
            .oneshot(
                Request::builder()
                    .method("POST")
                    .uri("/api/features/quick-refund/reviews/signoff")
                    .header("content-type", "application/json")
                    .header("x-studio-user", "data-bob")
                    .body(Body::from(signoff.to_string()))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(res.status(), StatusCode::OK);

        // 3. Greenlight & approve
        let res = app
            .clone()
            .oneshot(
                Request::builder()
                    .method("POST")
                    .uri("/api/features/quick-refund/greenlight")
                    .header("x-studio-user", "creator-alice")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(res.status(), StatusCode::OK);

        let approve = json!({ "version": 1 });
        let res = app
            .clone()
            .oneshot(
                Request::builder()
                    .method("POST")
                    .uri("/api/features/quick-refund/approve")
                    .header("content-type", "application/json")
                    .header("x-studio-user", "pm-carol")
                    .body(Body::from(approve.to_string()))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(res.status(), StatusCode::OK);
        let body = res.into_body().collect().await.unwrap().to_bytes();
        let approved: Value = serde_json::from_slice(&body).unwrap();
        assert_eq!(approved["approvedVersion"], 1);
        assert_eq!(approved["approvedBy"], "pm-carol");
    }
}
