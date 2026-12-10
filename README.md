# Veeva Product Studio

A shared PM + Creator + Specialist workspace where:
- **Veeva Product Studio (Rust + SQLite)** holds 100% of the production-process state (PM briefs, AI clarifications, derived specs, implementation plans, specialist reviews, greenlights, E2E test runs, pinned feedback, and approvals).
- **GitHub** holds **only code** (`prototypes/<slug>/vN/...`), with zero GitHub Issues/tickets.

## Running Locally

### 1. Frontend (with built-in standalone Studio Store)
```bash
npm install
npm run dev
```

### 2. Rust Backend (multi-computer shared Studio DB)
```bash
cd server
cargo run
```
The server listens on `http://localhost:8080` (configurable via `PORT` and `DATABASE_PATH`).
In the app, open **⚙ Settings** and set **Studio Server URL** to `http://localhost:8080` (or your deployed Rust server URL).

### 3. Tests
```bash
# Rust backend tests
cd server && cargo test

# Frontend build & Playwright E2E smoke tests
npm run build && npm run test:smoke
```
