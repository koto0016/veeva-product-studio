# Veeva Product Studio

A shared workspace where a Product Manager, a Creator, and (only when needed) specialists take an idea to an approved, tested prototype:

**Idea → One-pager → Specs → Code → PM approval** — with the ceremony scaled automatically:

| AI-detected size | Example | What happens |
|---|---|---|
| Micro change | "Make the confirm button red" | Idea = one-pager = spec → applied to code → tests → PM |
| Feature | "Instant refunds with store-credit bonus" | 1–2 business challenges → one-pager → specs + flagged decisions + key UI check → code |
| Major initiative | "Multi-role returns portal" | Deeper challenge → full 4-track specs (UX, infra, coding, data) → decisions/experts → code |

PM and Creator can override with **Expand** / **Fast-track**.

## Key ideas
- **One-pager is the hand-over** from PM to Creator (what it is, for whom, key boundary, out of scope, success metric).
- **Flagged decisions**: AI marks critical trade-offs (data availability, security, architecture). Critical open decisions block greenlight. The Creator decides, **asks the PM** (one-click choice in the PM's inbox), or **asks an expert**.
- **Key UI check**: the PM approves the key screen early, so final review has no surprises.
- **References**: highlight part of an existing feature (live DOM hints are captured), paste a screenshot (⌘V), or capture a web page via the server. Tagged as `[Ref 1]` in the idea.
- **Tests**: AI drafts step-based tests (`click #id`, `select "x" in #id`, `expect #id contains "…"`); the Creator edits them; they run in a sandboxed iframe.

## Architecture
- `src/` — TypeScript single-screen app (Vite). `ui/` (controller + pure views), `services/` (AI pipeline, E2E runner, references), `providers/` (storage).
- `server/` — **Rust (Axum + SQLite)** system of record for the whole production process. One JSON process document per feature + relational tables for versions, comments, reviews, E2E runs, approvals. `POST /api/snapshot` captures public URLs with headless Chromium (SSRF-guarded).
- `seed/quick-refund.json` — sample shared by frontend and backend.
- **GitHub holds only code** (`prototypes/<slug>/vN/`). No issues or tickets.
- Without a server URL the app runs standalone with a local browser store (GitHub Pages demo).

See [BACKLOG.md](BACKLOG.md) for parked ideas (e.g. Chrome capture extension).

## Run
```bash
npm install && npm run dev            # frontend on http://localhost:4173
cd server && cargo run                # backend on http://localhost:8080 (PORT, DATABASE_PATH, SNAPSHOT_CMD)
```
Then open ⚙ in the app and set the Studio server URL.

## Test
```bash
cd server && cargo test               # Rust API + lifecycle + SSRF guard
npm run build && npm run test:smoke   # Playwright: sample, micro, feature flow, references
STUDIO_SERVER_URL=http://127.0.0.1:8080 npx playwright test tests/server.spec.ts  # optional, against a running server
```
