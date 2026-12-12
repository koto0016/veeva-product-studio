# Veeva Product Studio — Idea Backlog

Ideas we want later but deliberately did not build yet.

## Chrome extension: "Capture Reference to Studio"
- Toolbar button in any Chrome tab (external sites, competitors, logged-in staging apps).
- PM draws a rectangle → extension sends cropped screenshot, page URL, and DOM hints (tag, text, selector) of the selected element to the active idea in Studio (`POST /api/features/:slug/references`).
- Why: works on sites that block iframes (`X-Frame-Options`/CSP) and behind SSO, using the PM's real browser session.

## Live in-app web browser for references
- Proxy-rendered browsing inside Studio. Parked: most sites block framing and proxies break modern JS apps. Screenshot paste + URL snapshot cover the need for now.

## Other
- Real "Sign in with GitHub" via OAuth proxy (replace pasted token).
- Postgres instead of SQLite for multi-instance hosting.
- Server-side LLM key management and server-side Playwright E2E runs.
- Full-stack previews (backend + frontend + API) per version.
- Auto-calibrate ceremony from history (fewer expert reviews as AI accuracy improves).
