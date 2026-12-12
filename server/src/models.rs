use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use std::collections::HashMap;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PinPoint {
    pub x: f64,
    pub y: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SpecialistReview {
    pub role: String,
    pub target: String,
    pub version: i64,
    pub status: String,
    pub requested_by: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub assignee: Option<String>,
    pub note: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub signed_off_by: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct E2EStepResult {
    pub name: String,
    pub passed: bool,
    pub detail: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct E2ERunResult {
    pub version: i64,
    pub passed: bool,
    pub total: i64,
    pub passed_count: i64,
    pub ran_at: String,
    pub ran_by: String,
    pub steps: Vec<E2EStepResult>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PrototypeVersion {
    pub version: i64,
    pub label: String,
    pub kind: String,
    pub title: String,
    pub summary: String,
    pub created_at: String,
    pub author: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub html_content: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub image_data_url: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub preview_url: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FeedbackComment {
    pub id: String,
    pub author: String,
    pub version: i64,
    pub body: String,
    pub created_at: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub pin: Option<PinPoint>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub is_system: Option<bool>,
}

/// A feature = one process document (ceremony, stage, idea, onePager, specs, tests)
/// flattened alongside relational collaboration records.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Feature {
    pub slug: String,
    pub title: String,
    #[serde(flatten)]
    pub process: Map<String, Value>,
    pub versions: Vec<PrototypeVersion>,
    pub comments: Vec<FeedbackComment>,
    pub reviews: Vec<SpecialistReview>,
    pub e2e_results: HashMap<i64, E2ERunResult>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub approved_version: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub approved_by: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub approved_at: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct SaveProcessPayload {
    pub title: String,
    pub process: Map<String, Value>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AddCommentPayload {
    pub version: i64,
    pub body: String,
    pub pin: Option<PinPoint>,
    #[serde(default)]
    pub is_system: bool,
}

#[derive(Debug, Deserialize)]
pub struct RequestReviewPayload {
    pub target: String,
    pub version: i64,
    pub role: String,
    pub note: String,
    pub assignee: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct SignOffPayload {
    pub target: String,
    pub version: i64,
    pub role: String,
}

#[derive(Debug, Deserialize)]
pub struct ApprovePayload {
    pub version: i64,
}

#[derive(Debug, Deserialize)]
pub struct SnapshotPayload {
    pub url: String,
}
