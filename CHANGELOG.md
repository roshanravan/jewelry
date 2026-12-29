# Changelog

All notable user-facing changes to **Rayan Gems Inc. — Smart Jewelry Concierge Platform** (`roshanravan/jewelry`) are documented in this file. Never record API keys, secrets, tokens, or client PII here.

## [2.4.2] - 2026-12-28

### Added
- **Searchable Multi-Select Trade Affiliations (`trade-sell` & `trade-buy`):** Replaced the single Trade Affiliation `<select>` with a searchable multi-select chip picker pre-seeded with `JBT`, `RapNet`, `Polygon`, `Independent / Private Dealer`, and all 16 core jewelry & gemology trade organizations (`JA`, `AGS`, `GIA`, `JVC`, `DDC`, `WJA`, `NAJA`, `MJSA`, `IGI`, `DCA`, `WFDB`, `AGTA`, `CPAA`, `RJC`, `NCDIA`, `DMIA` — `DDC` and `WFDB` deduplicated; phone numbers omitted).
- **Inline Custom "+ Add unlisted affiliation":** Supports adding one or more unlisted bourses/guilds (`source: 'manual'`) via inline button or Enter key, with case-insensitive/whitespace/acronym deduplication, `sessionStorage` draft persistence/clear, and backward-compatible migration of legacy single-string drafts.
- **Multi-Affiliation Dossier & Email Serialization:** Exports `client.tradeAffiliations` as an array in `dossier_${caseId}.json` and `/api/submit` while rendering comma-separated affiliations across the live Digital Case Dossier, Copy Formatted Dossier, compact `mailto:` (`< 1,800` chars), WhatsApp dispatch, Print/Save PDF, and Resend HTML emails.

## [2.4.1] - 2026-12-28

### Fixed
- **Trade Offer & Concierge Email Handoff:** Promoted a primary **Send via Email** button directly alongside **Send via WhatsApp**, keeping **Copy Formatted Dossier** and **Print / Save PDF** as always-available zero-loss fallbacks.
- **Compact `mailto:` Fallback (<1,800 chars):** Capped `buildMailtoUrl()` body length strictly under 1,800 characters (`MAX_MAILTO_BODY_CHARS = 1750`) with clean line-boundary truncation so desktop and mobile email clients never silently drop long multi-item Trade Offer dossiers.
- **Error Banner Gating:** Gated the anti-bot / relay fallback warning banner strictly on an explicit failed submit attempt (`submitAttemptedFailed && submissionWarning`) and prevented stale warnings from persisting in `sessionStorage` drafts.

### Changed
- **Server-Side Resend Sender (`RESEND_FROM_EMAIL`):** Wired `backend/worker.js` and `backend/wrangler.toml` through RFC 5322 sender sanitization (`resolveResendFromAddress`) using `RESEND_API_KEY` + `RESEND_FROM_EMAIL` with the verified `roshanravan.omg.lol` sender (`Rayan Gems Concierge <concierge@roshanravan.omg.lol>`), replacing legacy `onboarding@resend.dev`.
- **Top-Bar Cleanup:** Removed legacy `Est. 2006` strings from the persistent top authority bar, hero eyebrow, modal header, footer brand line, and advisory kickers while preserving `client_supplied_unverified` provenance tags across all intake flows.

## [2.4.0] - 2026-12-28

### Added
- **Shared Gem Brain `v1.2.0`:** Published public-safe `signed-houses.json` (143 auction houses incl. `M. Gérard` / `André Vassort` and `artist_jewelry`), `watch-brands.json` (203 auction-house & independent watchmakers incl. `Louis Cottier`, `David Ramsay`, and `notable_case_and_dial_makers`), `watch-taxonomy.json`, and `plaque-tags.json`.
- **Signed Jewelry Attribution, Watches / Timepieces & Universal `Other (specify)`:** Added Signed Jewelry attribution controls, full `Timepieces / Watches` horological intake across all 6 modes, and universal `Other (specify)` free-text fallbacks on every dropdown without granting public writes to `shared-gem-brain`.
- **CDC Lab Support (`v1.1.0`):** Added **CDC — C. Dunaigre Consulting GmbH** with bare-`CDC` disambiguation and graceful `Other / Unlisted Lab` verbatim preservation.
