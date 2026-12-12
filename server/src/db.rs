use crate::models::{
    E2ERunResult, Feature, FeedbackComment, PinPoint, PrototypeVersion, SpecialistReview,
};
use rusqlite::{params, Connection, OptionalExtension, Result};
use serde_json::{Map, Value};
use std::collections::HashMap;
use std::sync::{Arc, Mutex};

const SCHEMA_VERSION: i64 = 2;
const SEED_JSON: &str = include_str!("../../seed/quick-refund.json");
const SEED_V1_HTML: &str = include_str!("../../prototypes/quick-refund/v1/index.html");

fn now() -> String {
    chrono::Utc::now().to_rfc3339()
}

fn new_id() -> String {
    uuid::Uuid::new_v4().to_string()
}

#[derive(Clone)]
pub struct Db {
    conn: Arc<Mutex<Connection>>,
}

impl Db {
    pub fn open(path: &str) -> Result<Self> {
        Self::init(Connection::open(path)?)
    }

    #[cfg(test)]
    pub fn open_in_memory() -> Result<Self> {
        Self::init(Connection::open_in_memory()?)
    }

    fn init(conn: Connection) -> Result<Self> {
        let db = Self { conn: Arc::new(Mutex::new(conn)) };
        db.migrate()?;
        db.seed_if_empty()?;
        Ok(db)
    }

    fn migrate(&self) -> Result<()> {
        let conn = self.conn.lock().expect("db lock");
        let version: i64 = conn.query_row("PRAGMA user_version", [], |r| r.get(0))?;
        if version < SCHEMA_VERSION {
            // Pre-v2 dev databases used a different feature shape; rebuild them.
            conn.execute_batch(
                "DROP TABLE IF EXISTS e2e_results; DROP TABLE IF EXISTS reviews;
                 DROP TABLE IF EXISTS comments; DROP TABLE IF EXISTS versions;
                 DROP TABLE IF EXISTS features;",
            )?;
        }
        conn.execute_batch(
            "
            PRAGMA foreign_keys = ON;
            CREATE TABLE IF NOT EXISTS features (
                slug TEXT PRIMARY KEY,
                title TEXT NOT NULL,
                process_json TEXT NOT NULL,
                approved_version INTEGER,
                approved_by TEXT,
                approved_at TEXT,
                created_at TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS versions (
                feature_slug TEXT NOT NULL REFERENCES features(slug) ON DELETE CASCADE,
                version INTEGER NOT NULL,
                json TEXT NOT NULL,
                PRIMARY KEY(feature_slug, version)
            );
            CREATE TABLE IF NOT EXISTS comments (
                id TEXT PRIMARY KEY,
                feature_slug TEXT NOT NULL REFERENCES features(slug) ON DELETE CASCADE,
                version INTEGER NOT NULL,
                author TEXT NOT NULL,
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
                json TEXT NOT NULL,
                PRIMARY KEY(feature_slug, target, version, role)
            );
            CREATE TABLE IF NOT EXISTS e2e_results (
                feature_slug TEXT NOT NULL REFERENCES features(slug) ON DELETE CASCADE,
                version INTEGER NOT NULL,
                json TEXT NOT NULL,
                PRIMARY KEY(feature_slug, version)
            );
            ",
        )?;
        conn.execute_batch(&format!("PRAGMA user_version = {SCHEMA_VERSION};"))?;
        Ok(())
    }

    fn seed_if_empty(&self) -> Result<()> {
        let count: i64 = {
            let conn = self.conn.lock().expect("db lock");
            conn.query_row("SELECT COUNT(*) FROM features", [], |r| r.get(0))?
        };
        if count > 0 {
            return Ok(());
        }

        let mut seed: Map<String, Value> = serde_json::from_str(SEED_JSON).expect("valid seed json");
        let slug = seed.remove("slug").and_then(|v| v.as_str().map(String::from)).unwrap();
        let title = seed.remove("title").and_then(|v| v.as_str().map(String::from)).unwrap();
        let comments: Vec<FeedbackComment> =
            serde_json::from_value(seed.remove("comments").unwrap_or(Value::Array(vec![]))).unwrap();
        let reviews: Vec<SpecialistReview> =
            serde_json::from_value(seed.remove("reviews").unwrap_or(Value::Array(vec![]))).unwrap();

        self.save_process(&slug, &title, &seed)?;
        self.insert_version(
            &slug,
            &PrototypeVersion {
                version: 1,
                label: "v1".into(),
                kind: "static-html".into(),
                title: "Quick Refund Flow v1".into(),
                summary: "Initial interactive refund selector with store credit bonus.".into(),
                created_at: "2026-12-10T22:30:00Z".into(),
                author: "creator-demo".into(),
                html_content: Some(SEED_V1_HTML.to_string()),
                image_data_url: None,
                preview_url: None,
            },
        )?;
        let conn = self.conn.lock().expect("db lock");
        for c in comments {
            conn.execute(
                "INSERT INTO comments (id, feature_slug, version, author, body, created_at, pin_x, pin_y, is_system)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
                params![
                    c.id, slug, c.version, c.author, c.body, c.created_at,
                    c.pin.as_ref().map(|p| p.x), c.pin.as_ref().map(|p| p.y),
                    c.is_system.unwrap_or(false) as i64
                ],
            )?;
        }
        for r in reviews {
            conn.execute(
                "INSERT INTO reviews (feature_slug, target, version, role, json) VALUES (?1, ?2, ?3, ?4, ?5)",
                params![slug, r.target, r.version, r.role, serde_json::to_string(&r).unwrap()],
            )?;
        }
        Ok(())
    }

    // ---------------- Queries ----------------

    pub fn list_features(&self) -> Result<Vec<Feature>> {
        let conn = self.conn.lock().expect("db lock");
        let mut stmt = conn.prepare(
            "SELECT slug, title, process_json, approved_version, approved_by, approved_at
             FROM features ORDER BY created_at ASC, rowid ASC",
        )?;
        let mut features = stmt
            .query_map([], |row| {
                let process_json: String = row.get(2)?;
                Ok(Feature {
                    slug: row.get(0)?,
                    title: row.get(1)?,
                    process: serde_json::from_str(&process_json).unwrap_or_default(),
                    versions: vec![],
                    comments: vec![],
                    reviews: vec![],
                    e2e_results: HashMap::new(),
                    approved_version: row.get(3)?,
                    approved_by: row.get(4)?,
                    approved_at: row.get(5)?,
                })
            })?
            .collect::<Result<Vec<_>>>()?;

        for f in &mut features {
            f.versions = conn
                .prepare("SELECT json FROM versions WHERE feature_slug = ?1 ORDER BY version")?
                .query_map(params![f.slug], |r| r.get::<_, String>(0))?
                .filter_map(|j| j.ok().and_then(|s| serde_json::from_str(&s).ok()))
                .collect();

            f.comments = conn
                .prepare(
                    "SELECT id, author, version, body, created_at, pin_x, pin_y, is_system
                     FROM comments WHERE feature_slug = ?1 ORDER BY created_at, rowid",
                )?
                .query_map(params![f.slug], |row| {
                    let pin = match (row.get::<_, Option<f64>>(5)?, row.get::<_, Option<f64>>(6)?) {
                        (Some(x), Some(y)) => Some(PinPoint { x, y }),
                        _ => None,
                    };
                    let sys: i64 = row.get(7)?;
                    Ok(FeedbackComment {
                        id: row.get(0)?,
                        author: row.get(1)?,
                        version: row.get(2)?,
                        body: row.get(3)?,
                        created_at: row.get(4)?,
                        pin,
                        is_system: (sys != 0).then_some(true),
                    })
                })?
                .collect::<Result<Vec<_>>>()?;

            f.reviews = conn
                .prepare("SELECT json FROM reviews WHERE feature_slug = ?1 ORDER BY rowid")?
                .query_map(params![f.slug], |r| r.get::<_, String>(0))?
                .filter_map(|j| j.ok().and_then(|s| serde_json::from_str(&s).ok()))
                .collect();

            let rows: Vec<String> = conn
                .prepare("SELECT json FROM e2e_results WHERE feature_slug = ?1")?
                .query_map(params![f.slug], |r| r.get::<_, String>(0))?
                .filter_map(|j| j.ok())
                .collect();
            for json in rows {
                if let Ok(res) = serde_json::from_str::<E2ERunResult>(&json) {
                    f.e2e_results.insert(res.version, res);
                }
            }
        }
        Ok(features)
    }

    pub fn feature_exists(&self, slug: &str) -> Result<bool> {
        let conn = self.conn.lock().expect("db lock");
        Ok(conn
            .query_row("SELECT 1 FROM features WHERE slug = ?1", params![slug], |_| Ok(()))
            .optional()?
            .is_some())
    }

    // ---------------- Mutations ----------------

    pub fn save_process(&self, slug: &str, title: &str, process: &Map<String, Value>) -> Result<()> {
        let conn = self.conn.lock().expect("db lock");
        let json = serde_json::to_string(process).unwrap();
        conn.execute(
            "INSERT INTO features (slug, title, process_json, created_at) VALUES (?1, ?2, ?3, ?4)
             ON CONFLICT(slug) DO UPDATE SET title = excluded.title, process_json = excluded.process_json",
            params![slug, title, json, now()],
        )?;
        Ok(())
    }

    fn insert_version(&self, slug: &str, v: &PrototypeVersion) -> Result<()> {
        let conn = self.conn.lock().expect("db lock");
        conn.execute(
            "INSERT INTO versions (feature_slug, version, json) VALUES (?1, ?2, ?3)
             ON CONFLICT(feature_slug, version) DO UPDATE SET json = excluded.json",
            params![slug, v.version, serde_json::to_string(v).unwrap()],
        )?;
        Ok(())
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
        let c = FeedbackComment {
            id: new_id(),
            author: author.into(),
            version,
            body: body.trim().into(),
            created_at: now(),
            pin: pin.cloned(),
            is_system: is_system.then_some(true),
        };
        let conn = self.conn.lock().expect("db lock");
        conn.execute(
            "INSERT INTO comments (id, feature_slug, version, author, body, created_at, pin_x, pin_y, is_system)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
            params![
                c.id, slug, c.version, c.author, c.body, c.created_at,
                pin.map(|p| p.x), pin.map(|p| p.y), is_system as i64
            ],
        )?;
        Ok(c)
    }

    pub fn save_version(&self, slug: &str, v: &PrototypeVersion) -> Result<()> {
        self.insert_version(slug, v)?;
        self.add_comment(slug, v.version, &v.author, &format!("Published {}: {}", v.label, v.summary), None, true)?;
        Ok(())
    }

    pub fn request_review(&self, slug: &str, review: &SpecialistReview) -> Result<()> {
        {
            let conn = self.conn.lock().expect("db lock");
            conn.execute(
                "INSERT INTO reviews (feature_slug, target, version, role, json) VALUES (?1, ?2, ?3, ?4, ?5)
                 ON CONFLICT(feature_slug, target, version, role) DO UPDATE SET json = excluded.json",
                params![slug, review.target, review.version, review.role, serde_json::to_string(review).unwrap()],
            )?;
        }
        self.add_comment(
            slug,
            review.version,
            &review.requested_by,
            &format!("Requested {} review ({}): {}", review.role, review.target, review.note),
            None,
            true,
        )?;
        Ok(())
    }

    pub fn sign_off_review(&self, slug: &str, target: &str, version: i64, role: &str, actor: &str) -> Result<bool> {
        let updated = {
            let conn = self.conn.lock().expect("db lock");
            let json: Option<String> = conn
                .query_row(
                    "SELECT json FROM reviews WHERE feature_slug = ?1 AND target = ?2 AND version = ?3 AND role = ?4",
                    params![slug, target, version, role],
                    |r| r.get(0),
                )
                .optional()?;
            match json.and_then(|j| serde_json::from_str::<SpecialistReview>(&j).ok()) {
                Some(mut r) => {
                    r.status = "signed-off".into();
                    r.signed_off_by = Some(actor.into());
                    conn.execute(
                        "UPDATE reviews SET json = ?1 WHERE feature_slug = ?2 AND target = ?3 AND version = ?4 AND role = ?5",
                        params![serde_json::to_string(&r).unwrap(), slug, target, version, role],
                    )?;
                    true
                }
                None => false,
            }
        };
        if updated {
            self.add_comment(slug, version, actor, &format!("{role} signed off ({target})."), None, true)?;
        }
        Ok(updated)
    }

    pub fn record_e2e(&self, slug: &str, res: &E2ERunResult) -> Result<()> {
        {
            let conn = self.conn.lock().expect("db lock");
            conn.execute(
                "INSERT INTO e2e_results (feature_slug, version, json) VALUES (?1, ?2, ?3)
                 ON CONFLICT(feature_slug, version) DO UPDATE SET json = excluded.json",
                params![slug, res.version, serde_json::to_string(res).unwrap()],
            )?;
        }
        let label = if res.passed { "PASSED" } else { "FAILED" };
        self.add_comment(
            slug,
            res.version,
            &res.ran_by,
            &format!("E2E {label} ({}/{}) on v{}.", res.passed_count, res.total, res.version),
            None,
            true,
        )?;
        Ok(())
    }

    pub fn approve_version(&self, slug: &str, version: i64, actor: &str) -> Result<()> {
        {
            let conn = self.conn.lock().expect("db lock");
            let process_json: String =
                conn.query_row("SELECT process_json FROM features WHERE slug = ?1", params![slug], |r| r.get(0))?;
            let mut process: Map<String, Value> = serde_json::from_str(&process_json).unwrap_or_default();
            process.insert("stage".into(), Value::String("approved".into()));
            conn.execute(
                "UPDATE features SET approved_version = ?1, approved_by = ?2, approved_at = ?3, process_json = ?4 WHERE slug = ?5",
                params![version, actor, now(), serde_json::to_string(&process).unwrap(), slug],
            )?;
        }
        self.add_comment(slug, version, actor, &format!("Approved v{version} for release."), None, true)?;
        Ok(())
    }
}
