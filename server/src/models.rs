use serde::{Deserialize, Serialize};
use std::collections::HashMap;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "kebab-case")]
pub enum ArtifactKind {
    StaticHtml,
    Graphic,
    FullstackPreview,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "kebab-case")]
pub enum BriefScope {
    Improvement,
    Feature,
    FullApp,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ClarificationQA {
    pub id: String,
    pub question: String,
    pub reason: String,
    pub answer: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DerivedSpec {
    pub summary: String,
    pub customer_and_goal: String,
    pub capabilities: Vec<String>,
    pub edge_cases: Vec<String>,
    pub success_criteria: Vec<String>,
    pub locked_at: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImplementationPlan {
    pub architecture: String,
    pub data_model: String,
    pub ui_flow: String,
    pub test_strategy: String,
    pub greenlit_by: Option<String>,
    pub greenlit_at: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BriefState {
    pub scope: BriefScope,
    pub raw_input: String,
    pub clarifications: Vec<ClarificationQA>,
    pub spec: Option<DerivedSpec>,
}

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
    pub assignee: Option<String>,
    pub note: String,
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
    pub kind: ArtifactKind,
    pub title: String,
    pub summary: String,
    pub created_at: String,
    pub author: String,
    pub html_content: Option<String>,
    pub image_data_url: Option<String>,
    pub preview_url: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FeedbackComment {
    pub id: String,
    pub author: String,
    pub author_avatar: Option<String>,
    pub version: i64,
    pub body: String,
    pub created_at: String,
    pub pin: Option<PinPoint>,
    pub is_system: Option<bool>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Feature {
    pub slug: String,
    pub title: String,
    pub brief: BriefState,
    pub plan: Option<ImplementationPlan>,
    pub versions: Vec<PrototypeVersion>,
    pub comments: Vec<FeedbackComment>,
    pub reviews: Vec<SpecialistReview>,
    pub e2e_results: HashMap<i64, E2ERunResult>,
    pub approved_version: Option<i64>,
    pub approved_by: Option<String>,
    pub approved_at: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveBriefPayload {
    pub title: String,
    pub brief: BriefState,
    pub plan: Option<ImplementationPlan>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AddCommentPayload {
    pub version: i64,
    pub body: String,
    pub pin: Option<PinPoint>,
    pub author: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RequestReviewPayload {
    pub target: String,
    pub version: i64,
    pub role: String,
    pub note: String,
    pub assignee: Option<String>,
    pub requested_by: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SignOffPayload {
    pub target: String,
    pub version: i64,
    pub role: String,
    pub signed_off_by: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ApprovePayload {
    pub version: i64,
    pub approved_by: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ActorPayload {
    pub actor: Option<String>,
}
