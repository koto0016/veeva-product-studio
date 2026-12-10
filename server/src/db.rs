use crate::models::{
    ArtifactKind, BriefScope, BriefState, ClarificationQA, DerivedSpec, E2ERunResult, Feature,
    FeedbackComment, ImplementationPlan, PinPoint, PrototypeVersion, SpecialistReview,
};
use rusqlite::{params, Connection, Result};
use std::collections::HashMap;
use std::sync::{Arc, Mutex};

const SAMPLE_V1_HTML: &str = include_str!("../../prototypes/quick-refund/v1/index.html");

#[derive(Clone)]
pub struct Db {
    conn: Arc<Mutex<Connection>>,
}

impl Db {
    pub fn open(path: &str) -> Result<Self> {
        let conn = Connection::open(path)?;
        let db = Self {
            conn: Arc::new(Mutex::new(conn)),
        };
        db.init_schema()?;
        db.seed_if_empty()?;
        Ok(db)
    }

    #[cfg(test)]
    pub fn open_in_memory() -> Result<Self> {
        let conn = Connection::open_in_memory()?;
        let db = Self {
            conn: Arc::new(Mutex::new(conn)),
        };
        db.init_schema()?;
        db.seed_if_empty()?;
        Ok(db)
    }

    fn init_schema(&self) -> Result<()> {
        let conn = self.conn.lock().expect("db lock");
        conn.execute_batch(
            "
            PRAGMA foreign_keys = ON;
            CREATE TABLE IF NOT EXISTS features (
                slug TEXT PRIMARY KEY,
                title TEXT NOT NULL,
                brief_json TEXT NOT NULL,
                plan_json TEXT,
                approved_version INTEGER,
                approved_by TEXT,
                approved_at TEXT,
                created_at TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS versions (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                feature_slug TEXT NOT NULL REFERENCES features(slug) ON DELETE CASCADE,
                version INTEGER NOT NULL,
                label TEXT NOT NULL,
                kind TEXT NOT NULL,
                title TEXT NOT NULL,
                summary TEXT NOT NULL,
                created_at TEXT NOT NULL,
                author TEXT NOT NULL,
                html_content TEXT,
                image_data_url TEXT,
                preview_url TEXT,
                UNIQUE(feature_slug, version)
            );
            CREATE TABLE IF NOT EXISTS comments (
                id TEXT PRIMARY KEY,
                feature_slug TEXT NOT NULL REFERENCES features(slug) ON DELETE CASCADE,
                version INTEGER NOT NULL,
                author TEXT NOT NULL,
                author_avatar TEXT,
                body TEXT NOT NULL,
                created_at TEXT NOT NULL,
                pin_x REAL,
                pin_y REAL,
                is_system INTEGER NOT NULL DEFAULT 0
            );
            CREATE TABLE IF NOT EXISTS reviews (
                feature_slug TEXT NOT NULL REFERENCES features(slug) ON DELETE CASCADE,
                target TEXT NOT NULL,
                version INTEGER NOT NULL,
                role TEXT NOT NULL,
                status TEXT NOT NULL,
                requested_by TEXT NOT NULL,
                assignee TEXT,
                note TEXT NOT NULL,
                signed_off_by TEXT,
                PRIMARY KEY(feature_slug, target, version, role)
            );
            CREATE TABLE IF NOT EXISTS e2e_results (
                feature_slug TEXT NOT NULL REFERENCES features(slug) ON DELETE CASCADE,
                version INTEGER NOT NULL,
                result_json TEXT NOT NULL,
                PRIMARY KEY(feature_slug, version)
            );
            ",
        )
    }

    fn seed_if_empty(&self) -> Result<()> {
        let conn = self.conn.lock().expect("db lock");
        let count: i64 = conn.query_row("SELECT COUNT(*) FROM features", [], |r| r.get(0))?;
        if count > 0 {
            return Ok(());
        }

        let brief = BriefState {
            scope: BriefScope::Feature,
            raw_input: "Shoppers hate that refunds take 5 clicks and hide when they get paid. Let them pick a return reason and get an instant refund—give a 5% bonus for store credit vs. card refund, and make damaged items fast-track.".into(),
            clarifications: vec![
                ClarificationQA {
                    id: "q1".into(),
                    reason: "Conflict check".into(),
                    question: "Should \"instant refund\" apply to all orders or require review above a dollar threshold?".into(),
                    answer: "Instant up to $150; higher-value orders route to manual review.".into(),
                },
                ClarificationQA {
                    id: "q2".into(),
                    reason: "Data & tracking".into(),
                    question: "Which analytics events should the Data PM see for return reasons and credit vs. card choice?".into(),
                    answer: "Track refund_reason_selected and refund_method_confirmed with order value.".into(),
                },
            ],
            spec: Some(DerivedSpec {
                summary: "Single-screen instant refund flow with transparent payout timing and 5% store credit incentive.".into(),
                customer_and_goal: "Online shoppers returning an eligible order under $150 who want immediate payout clarity.".into(),
                capabilities: vec![
                    "Select return reason (including Damaged item fast-track)".into(),
                    "Compare Instant Store Credit (+5% bonus) vs. Original Card (2-3 days)".into(),
                    "Confirm refund in one click with immediate confirmation state".into(),
                ],
                edge_cases: vec![
                    "Orders over $150 should flag manual review instead of instant payout".into(),
                    "Damaged item waives any return shipping fee".into(),
                ],
                success_criteria: vec![
                    "Reduce refund submission from 5 steps to 1 screen".into(),
                    "Track reason + method conversion events accurately".into(),
                ],
                locked_at: Some("2026-12-10T22:28:00Z".into()),
            }),
        };

        let plan = ImplementationPlan {
            architecture: "Idempotent refund submission contract (POST /refunds with order_id + idempotency_key) behind static prototype adapter.".into(),
            data_model: "Events: refund_reason_selected, refund_method_confirmed { order_id, reason, method, payout_cents }.".into(),
            ui_flow: "Single card: Order summary -> Reason dropdown -> Store Credit vs. Card toggle -> Live payout summary -> Confirmation banner.".into(),
            test_strategy: "E2E checks: render order & controls, switch refund method, submit confirmation, verify status text.".into(),
            greenlit_by: None,
            greenlit_at: None,
        };

        conn.execute(
            "INSERT INTO features (slug, title, brief_json, plan_json, created_at) VALUES (?1, ?2, ?3, ?4, ?5)",
            params![
                "quick-refund",
                "Quick Refund Flow",
                serde_json::to_string(&brief).unwrap(),
                serde_json::to_string(&plan).unwrap(),
                "2026-12-10T22:25:00Z"
            ],
        )?;

        conn.execute(
            "INSERT INTO versions (feature_slug, version, label, kind, title, summary, created_at, author, html_content)
             VALUES (?1, 1, 'v1', 'static-html', 'Quick Refund Flow v1', 'Initial interactive refund selector with store credit bonus.', '2026-12-10T22:30:00Z', 'creator-demo', ?2)",
            params!["quick-refund", SAMPLE_V1_HTML],
        )?;

        conn.execute(
            "INSERT INTO comments (id, feature_slug, version, author, body, created_at, pin_x, pin_y, is_system)
             VALUES ('seed-1', 'quick-refund', 1, 'pm-demo', 'Great start! Can we add a \"Damaged item\" reason and show the exact refund total above the button?', '2026-12-10T22:32:00Z', 52.0, 44.0, 0)",
            [],
        )?;

        conn.execute(
            "INSERT INTO reviews (feature_slug, target, version, role, status, requested_by, note)
             VALUES ('quick-refund', 'plan', 1, 'System Architect', 'pending', 'creator-demo', 'Confirm idempotency key strategy & $150 manual-review threshold before scaling API.')",
            [],
        )?;

        Ok(())
    }

    pub fn list_features(&self) -> Result<Vec<Feature>> {
        let conn = self.conn.lock().expect("db lock");
        let mut stmt = conn.prepare(
            "SELECT slug, title, brief_json, plan_json, approved_version, approved_by, approved_at
             FROM features ORDER BY rowid ASC",
        )?;

        let rows = stmt.query_map([], |row| {
            let slug: String = row.get(0)?;
            let title: String = row.get(1)?;
            let brief_json: String = row.get(2)?;
            let plan_json: Option<String> = row.get(3)?;
            let approved_version: Option<i64> = row.get(4)?;
            let approved_by: Option<String> = row.get(5)?;
            let approved_at: Option<String> = row.get(6)?;

            let brief: BriefState = serde_json::from_str(&brief_json).unwrap();
            let plan: Option<ImplementationPlan> =
                plan_json.and_then(|s| serde_json::from_str(&s).ok());

            Ok(Feature {
                slug,
                title,
                brief,
                plan,
                versions: Vec::new(),
                comments: Vec::new(),
                reviews: Vec::new(),
                e2e_results: HashMap::new(),
                approved_version,
                approved_by,
                approved_at,
            })
        })?;

        let mut features: Vec<Feature> = rows.collect::<Result<Vec<_>>>()?;

        for f in &mut features {
            let mut v_stmt = conn.prepare(
                "SELECT version, label, kind, title, summary, created_at, author, html_content, image_data_url, preview_url
                 FROM versions WHERE feature_slug = ?1 ORDER BY version ASC",
            )?;
            f.versions = v_stmt
                .query_map(params![f.slug], |row| {
                    let kind_str: String = row.get(2)?;
                    let kind = match kind_str.as_str() {
                        "graphic" => ArtifactKind::Graphic,
                        "fullstack-preview" => ArtifactKind::FullstackPreview,
                        _ => ArtifactKind::StaticHtml,
                    };
                    Ok(PrototypeVersion {
                        version: row.get(0)?,
                        label: row.get(1)?,
                        kind,
                        title: row.get(3)?,
                        summary: row.get(4)?,
                        created_at: row.get(5)?,
                        author: row.get(6)?,
                        html_content: row.get(7)?,
                        image_data_url: row.get(8)?,
                        preview_url: row.get(9)?,
                    })
                })?
                .collect::<Result<Vec<_>>>()?;

            let mut c_stmt = conn.prepare(
                "SELECT id, author, author_avatar, version, body, created_at, pin_x, pin_y, is_system
                 FROM comments WHERE feature_slug = ?1 ORDER BY rowid ASC",
            )?;
            f.comments = c_stmt
                .query_map(params![f.slug], |row| {
                    let pin_x: Option<f64> = row.get(6)?;
                    let pin_y: Option<f64> = row.get(7)?;
                    let pin = match (pin_x, pin_y) {
                        (Some(x), Some(y)) => Some(PinPoint { x, y }),
                        _ => None,
                    };
                    let sys_int: i64 = row.get(8)?;
                    Ok(FeedbackComment {
                        id: row.get(0)?,
                        author: row.get(1)?,
                        author_avatar: row.get(2)?,
                        version: row.get(3)?,
                        body: row.get(4)?,
                        created_at: row.get(5)?,
                        pin,
                        is_system: if sys_int != 0 { Some(true) } else { None },
                    })
                })?
                .collect::<Result<Vec<_>>>()?;

            let mut r_stmt = conn.prepare(
                "SELECT role, target, version, status, requested_by, assignee, note, signed_off_by
                 FROM reviews WHERE feature_slug = ?1 ORDER BY rowid ASC",
            )?;
            f.reviews = r_stmt
                .query_map(params![f.slug], |row| {
                    Ok(SpecialistReview {
                        role: row.get(0)?,
                        target: row.get(1)?,
                        version: row.get(2)?,
                        status: row.get(3)?,
                        requested_by: row.get(4)?,
                        assignee: row.get(5)?,
                        note: row.get(6)?,
                        signed_off_by: row.get(7)?,
                    })
                })?
                .collect::<Result<Vec<_>>>()?;

            let mut e_stmt = conn.prepare(
                "SELECT version, result_json FROM e2e_results WHERE feature_slug = ?1",
            )?;
            let e_rows = e_stmt.query_map(params![f.slug], |row| {
                let version: i64 = row.get(0)?;
                let json: String = row.get(1)?;
                let res: E2ERunResult = serde_json::from_str(&json).unwrap();
                Ok((version, res))
            })?;
            for pair in e_rows {
                let (v, res) = pair?;
                f.e2e_results.insert(v, res);
            }
        }

        Ok(features)
    }

    pub fn get_feature(&self, slug: &str) -> Result<Option<Feature>> {
        let all = self.list_features()?;
        Ok(all.into_iter().find(|f| f.slug == slug))
    }

    pub fn save_brief_and_plan(
        &self,
        slug: &str,
        title: &str,
        brief: &BriefState,
        plan: Option<&ImplementationPlan>,
    ) -> Result<Feature> {
        {
            let conn = self.conn.lock().expect("db lock");
            let existing: Option<Option<String>> = conn
                .query_row(
                    "SELECT plan_json FROM features WHERE slug = ?1",
                    params![slug],
                    |r| r.get(0),
                )
                .ok();

            let existing_exists = existing.is_some();
            let brief_json = serde_json::to_string(brief).unwrap();
            let plan_json = match plan {
                Some(p) => Some(serde_json::to_string(p).unwrap()),
                None => existing.flatten(),
            };

            if existing_exists {
                conn.execute(
                    "UPDATE features SET title = ?1, brief_json = ?2, plan_json = ?3 WHERE slug = ?4",
                    params![title, brief_json, plan_json, slug],
                )?;
            } else {
                let now = chrono::Utc::now().to_rfc3339();
                conn.execute(
                    "INSERT INTO features (slug, title, brief_json, plan_json, created_at) VALUES (?1, ?2, ?3, ?4, ?5)",
                    params![slug, title, brief_json, plan_json, now],
                )?;
            }
        }
        Ok(self.get_feature(slug)?.unwrap())
    }

    pub fn greenlight_plan(&self, slug: &str, actor: &str) -> Result<Option<Feature>> {
        let now = chrono::Utc::now().to_rfc3339();
        {
            let conn = self.conn.lock().expect("db lock");
            let plan_json: Option<String> = conn
                .query_row(
                    "SELECT plan_json FROM features WHERE slug = ?1",
                    params![slug],
                    |r| r.get(0),
                )
                .ok()
                .flatten();

            let mut plan = plan_json
                .and_then(|s| serde_json::from_str::<ImplementationPlan>(&s).ok())
                .unwrap_or(ImplementationPlan {
                    architecture: String::new(),
                    data_model: String::new(),
                    ui_flow: String::new(),
                    test_strategy: String::new(),
                    greenlit_by: None,
                    greenlit_at: None,
                });

            plan.greenlit_by = Some(actor.to_string());
            plan.greenlit_at = Some(now.clone());

            conn.execute(
                "UPDATE features SET plan_json = ?1 WHERE slug = ?2",
                params![serde_json::to_string(&plan).unwrap(), slug],
            )?;

            conn.execute(
                "INSERT INTO comments (id, feature_slug, version, author, body, created_at, is_system)
                 VALUES (?1, ?2, 1, ?3, ?4, ?5, 1)",
                params![
                    uuid::Uuid::new_v4().to_string(),
                    slug,
                    actor,
                    format!("Greenlit implementation plan by @{actor}."),
                    now
                ],
            )?;
        }
        self.get_feature(slug)
    }

    pub fn add_comment(
        &self,
        slug: &str,
        version: i64,
        author: &str,
        body: &str,
        pin: Option<&PinPoint>,
        is_system: bool,
    ) -> Result<FeedbackComment> {
        let id = uuid::Uuid::new_v4().to_string();
        let now = chrono::Utc::now().to_rfc3339();
        let conn = self.conn.lock().expect("db lock");
        conn.execute(
            "INSERT INTO comments (id, feature_slug, version, author, body, created_at, pin_x, pin_y, is_system)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
            params![
                id,
                slug,
                version,
                author,
                body,
                now,
                pin.map(|p| p.x),
                pin.map(|p| p.y),
                if is_system { 1 } else { 0 }
            ],
        )?;

        Ok(FeedbackComment {
            id,
            author: author.to_string(),
            author_avatar: None,
            version,
            body: body.to_string(),
            created_at: now,
            pin: pin.cloned(),
            is_system: if is_system { Some(true) } else { None },
        })
    }

    pub fn request_review(
        &self,
        slug: &str,
        target: &str,
        version: i64,
        role: &str,
        note: &str,
        assignee: Option<&str>,
        requested_by: &str,
    ) -> Result<SpecialistReview> {
        let now = chrono::Utc::now().to_rfc3339();
        {
            let conn = self.conn.lock().expect("db lock");
            conn.execute(
                "INSERT INTO reviews (feature_slug, target, version, role, status, requested_by, assignee, note, signed_off_by)
                 VALUES (?1, ?2, ?3, ?4, 'pending', ?5, ?6, ?7, NULL)
                 ON CONFLICT(feature_slug, target, version, role)
                 DO UPDATE SET status = 'pending', requested_by = excluded.requested_by, assignee = excluded.assignee, note = excluded.note, signed_off_by = NULL",
                params![slug, target, version, role, requested_by, assignee, note],
            )?;

            conn.execute(
                "INSERT INTO comments (id, feature_slug, version, author, body, created_at, is_system)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, 1)",
                params![
                    uuid::Uuid::new_v4().to_string(),
                    slug,
                    version,
                    requested_by,
                    format!("Requested {role} review ({target}): {note}"),
                    now
                ],
            )?;
        }

        Ok(SpecialistReview {
            role: role.to_string(),
            target: target.to_string(),
            version,
            status: "pending".into(),
            requested_by: requested_by.to_string(),
            assignee: assignee.map(|s| s.to_string()),
            note: note.to_string(),
            signed_off_by: None,
        })
    }

    pub fn sign_off_review(
        &self,
        slug: &str,
        target: &str,
        version: i64,
        role: &str,
        actor: &str,
    ) -> Result<Option<SpecialistReview>> {
        let now = chrono::Utc::now().to_rfc3339();
        let conn = self.conn.lock().expect("db lock");
        conn.execute(
            "UPDATE reviews SET status = 'signed-off', signed_off_by = ?1
             WHERE feature_slug = ?2 AND target = ?3 AND version = ?4 AND role = ?5",
            params![actor, slug, target, version, role],
        )?;

        conn.execute(
            "INSERT INTO comments (id, feature_slug, version, author, body, created_at, is_system)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, 1)",
            params![
                uuid::Uuid::new_v4().to_string(),
                slug,
                version,
                actor,
                format!("{role} signed off ({target}) by @{actor}."),
                now
            ],
        )?;

        let review = conn
            .query_row(
                "SELECT role, target, version, status, requested_by, assignee, note, signed_off_by
                 FROM reviews WHERE feature_slug = ?1 AND target = ?2 AND version = ?3 AND role = ?4",
                params![slug, target, version, role],
                |row| {
                    Ok(SpecialistReview {
                        role: row.get(0)?,
                        target: row.get(1)?,
                        version: row.get(2)?,
                        status: row.get(3)?,
                        requested_by: row.get(4)?,
                        assignee: row.get(5)?,
                        note: row.get(6)?,
                        signed_off_by: row.get(7)?,
                    })
                },
            )
            .ok();

        Ok(review)
    }

    pub fn record_e2e(&self, slug: &str, result: &E2ERunResult) -> Result<()> {
        let now = chrono::Utc::now().to_rfc3339();
        let conn = self.conn.lock().expect("db lock");
        conn.execute(
            "INSERT INTO e2e_results (feature_slug, version, result_json)
             VALUES (?1, ?2, ?3)
             ON CONFLICT(feature_slug, version)
             DO UPDATE SET result_json = excluded.result_json",
            params![slug, result.version, serde_json::to_string(result).unwrap()],
        )?;

        let label = if result.passed { "PASSED" } else { "FAILED" };
        conn.execute(
            "INSERT INTO comments (id, feature_slug, version, author, body, created_at, is_system)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, 1)",
            params![
                uuid::Uuid::new_v4().to_string(),
                slug,
                result.version,
                result.ran_by,
                format!(
                    "E2E {label} ({}/{} checks) on v{}.",
                    result.passed_count, result.total, result.version
                ),
                now
            ],
        )?;
        Ok(())
    }

    pub fn save_version(&self, slug: &str, version: &PrototypeVersion) -> Result<()> {
        let now = chrono::Utc::now().to_rfc3339();
        let kind_str = match version.kind {
            ArtifactKind::StaticHtml => "static-html",
            ArtifactKind::Graphic => "graphic",
            ArtifactKind::FullstackPreview => "fullstack-preview",
        };
        let conn = self.conn.lock().expect("db lock");
        conn.execute(
            "INSERT INTO versions (feature_slug, version, label, kind, title, summary, created_at, author, html_content, image_data_url, preview_url)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)
             ON CONFLICT(feature_slug, version)
             DO UPDATE SET kind = excluded.kind, title = excluded.title, summary = excluded.summary, html_content = excluded.html_content, image_data_url = excluded.image_data_url",
            params![
                slug,
                version.version,
                version.label,
                kind_str,
                version.title,
                version.summary,
                version.created_at,
                version.author,
                version.html_content,
                version.image_data_url,
                version.preview_url
            ],
        )?;
        conn.execute(
            "INSERT INTO comments (id, feature_slug, version, author, body, created_at, is_system)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, 1)",
            params![
                uuid::Uuid::new_v4().to_string(),
                slug,
                version.version,
                version.author,
                format!("Published {}: {}", version.label, version.summary),
                now
            ],
        )?;
        Ok(())
    }

    pub fn approve_version(&self, slug: &str, version: i64, actor: &str) -> Result<Option<Feature>> {
        let now = chrono::Utc::now().to_rfc3339();
        {
            let conn = self.conn.lock().expect("db lock");
            conn.execute(
                "UPDATE features SET approved_version = ?1, approved_by = ?2, approved_at = ?3 WHERE slug = ?4",
                params![version, actor, now, slug],
            )?;
            conn.execute(
                "INSERT INTO comments (id, feature_slug, version, author, body, created_at, is_system)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, 1)",
                params![
                    uuid::Uuid::new_v4().to_string(),
                    slug,
                    version,
                    actor,
                    format!("Approved v{version} by @{actor} for release."),
                    now
                ],
            )?;
        }
        self.get_feature(slug)
    }
}
