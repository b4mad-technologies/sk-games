---
title: "ADR 0136: Play and world origin separation"
summary: "Record the decision to separate the player and database origins."
kind: "decision"
audience: ["developer","operator"]
quality: "unverified"
tags: ["architecture","origins"]
---

# ADR-0136: play.spellkave.com and world.spellkave.com are separate origins

Internal endpoint and infrastructure names in this public record are anonymized
examples. Private references are identified by ADR number.

**Status:** Proposed
**Date:** 2026-09-15
**Author:** Marcel Hild (decision), Claude (record)
**Work Item:** Bead `sk-jay0.5.1.25` (epic), `sk-jay0.5.1.25.1` (this ADR)
**Amends:** ADR-0102 (D-5 edge hostname assignment), ADR-0112 (D-5 tunnel ingress table)
**Moved from:** sk-server ADR-0136 on 2026-11-29

---

## Context

`play.spellkave.com` is currently a hybrid origin. ADR-0102 D-5 put it on the
Cloudflare Tunnel path "later" alongside `mcp.spellkave.com`, and ADR-0112 D-5
enumerates it as one of the three hostnames resolved by `liveTunnel` in
`infra/cloudflare/tunnel.ts`. The primary tunnel ingress for that hostname
targets `http://world-service.example.test:3000` (`infra/cloudflare/tunnel.ts`), i.e.
the SpacetimeDB world service, not a web app.

At the same time, `apps/play/wrangler.jsonc` binds a Worker (`spellkave-play`)
to the narrow route `play.spellkave.com/app*`, and `apps/play/src/worker.ts`
serves the Play SPA only under `/app` (`PLAY_PREFIX = "/app"`) and proxies the
Account API only under `/app/api/*` (`API_PREFIX = "/app/api"`, an explicit
method+path allowlist, `PROXY_ROUTES`).

The result: the same hostname is simultaneously a public SpacetimeDB origin
(via the tunnel) and a Play web app origin (via the Worker route), and the
Worker never answers requests to `play.spellkave.com/`. `apps/website`,
`apps/account`, and `packages/spellkave-ui/src/composition/product-navigation.ts`
all link to `https://play.spellkave.com/app/`, never to the root — the `/app`
prefix is load-bearing today, not incidental.

This differs from every other Spellkave app origin. `maps.spellkave.com`,
`account.spellkave.com`, `admin.spellkave.com`, and `design.spellkave.com` are
each a plain `cloudflare.WorkersCustomDomain` serving a Worker's root
(`infra/cloudflare/worker.ts`). Play is the one exception, and the exception
is why `play.spellkave.com/` 404s and why the SpacetimeDB origin cannot be
addressed by a name of its own (`world-service.example.test` in-cluster, no public
DNS name that says "database").

Spellkave is in first external-deployment posture (root `CLAUDE.md`,
"Deployment Stage"): no live players are on `play.spellkave.com` today
(operator confirmed, 2026-09-15), so this change accepts brief downtime during
cutover rather than requiring a zero-downtime migration path.

## Decision

### D-1: The public SpacetimeDB origin moves to `world.spellkave.com`

`infra/cloudflare/tunnel.ts` gets a new Cloudflare Tunnel ingress hostname,
`world.spellkave.com`, on both the live primary tunnel ingress
(`http://world-service.example.test:3000`, matching the in-cluster Service name) and
the registered secondary fallback tunnel (today `http://127.0.0.1:3000`, the same
loopback shape used for `mcp`/`api` on that tunnel). A new `world.spellkave.com`
CNAME follows `liveTunnel`, the same pattern as the existing `mcpCname` /
`apiCname` / `playCname` records. `play.spellkave.com` is removed from both
tunnel ingress configs and from the CNAME set.

### D-2: `play.spellkave.com` becomes a pure `WorkersCustomDomain` serving the root

`play.spellkave.com` moves from a Cloudflare Tunnel CNAME + narrow Worker
route to a `cloudflare.WorkersCustomDomain` for Worker `spellkave-play`, the
same shape `maps`, `account`, `admin`, and `design` already use
(`infra/cloudflare/worker.ts`). Ownership splits the same way it does for
those four: `infra/cloudflare/worker.ts` (Pulumi, stack
`durandom/spellkave-cloudflare/prod`) owns the `spellkave-play`
`WorkersCustomDomain` hostname binding and the DNS record it creates; CI
(`apps/play/wrangler.jsonc`, `.github/workflows/play.yml`) owns only the
Worker script's versions, exactly as `maps.yml`/`operator.yml`/`account`'s
workflow do for their Workers. This is a change from today's shape, where
`infra/cloudflare/README.md`'s "Play Wrangler" row states Wrangler deploys
"the `spellkave-play` script **and** its narrow `play.spellkave.com/app*`
route... so one writer owns both" — that row describes the pre-cutover
hybrid and is out of date the moment this ADR's D-1/D-2 land; correcting it
is bead `sk-jay0.5.1.25.4`, not this ADR. `apps/play/wrangler.jsonc`'s
`routes` entry (`play.spellkave.com/app*`) is deleted outright — Wrangler
stops declaring any route once Pulumi owns the hostname binding.

The Play SPA serves from `/`, not `/app`. `apps/play/src/worker.ts` drops
`PLAY_PREFIX` and the path-rewrite in `assetRequest`; static assets are served
at their real paths. No `/app` alias, redirect, or dual-serving period is
kept — this is a clean cutover, not a compatibility shim, consistent with the
accepted brief-downtime posture.

### D-3: The Account-API proxy moves from `/app/api/*` to `/api/*`

`API_PREFIX` in `apps/play/src/worker.ts` becomes `/api`. The `PROXY_ROUTES`
allowlist (method + path pattern per entry) and its transport-not-principal
contract are unchanged: the Worker still forwards only the caller's
`authorization` header, mints no credential of its own, and every
authorization decision still lives in the Account API — the same posture
ADR-0110 D-2 states for the sibling admin Worker. Only the path prefix moves;
the allowlist membership does not change in this decision.

### D-4: Play's build points at the new world origin

`apps/play/src/lib/play-session.ts`'s `readWorldUrl` resolves
`VITE_SPELLKAVE_WORLD_URL`. The Play build sets this to
`https://world.spellkave.com`. Nothing else in the resolution function's
contract changes.

### D-5: Cross-origin browser calls from `play.spellkave.com` to `world.spellkave.com` need no CORS change

Splitting the origins makes the browser's calls to the database cross-origin
for the first time. Verified against SpacetimeDB 2.10.0
(`crates/client-api/src/routes/mod.rs:84-90`, upstream SpacetimeDB source):
the `/v1` router applies a `CorsLayer` with `allow_origin(Any)` and
`allow_headers` including `authorization`, `accept`, `content-type`. The
browser's two calls — `POST /v1/identity/websocket-token` (Bearer-authenticated,
CORS-preflighted) and the WebSocket `GET /v1/database/<name>/subscribe` (token
passed as a query parameter, not subject to CORS) — are both already permitted
from any origin. A live `OPTIONS` probe against the current combined origin
returned `Access-Control-Allow-Origin: *`, confirming this in production
before the split. No SpacetimeDB, gateway, or Cloudflare configuration change
is needed for the origin split itself.

This is stated for the record, not as a new guarantee: `allow_origin(Any)` plus
a bearer token already means any web origin — not only `play.spellkave.com` —
could call these two endpoints before this decision. The origin split does not
widen that; it only changes which hostname the Play SPA itself uses to do so.

### D-6: The WorkOS redirect URI changes; this is a manual dashboard step

`infra/runbooks/workos-production-cutover.md` lists the current Play redirect
URI as `https://play.spellkave.com/app/auth/callback`. It becomes
`https://play.spellkave.com/auth/callback`. This is a WorkOS dashboard edit to
the existing first-party application's allow-list, not a Pulumi resource; it
is out of scope for `infra/cloudflare` and is tracked as a runbook update
(bead `sk-jay0.5.1.25.4`).

### D-7: Compatibility, rollback, and what stays untouched

- **Compatibility:** no `/app` alias or redirect is kept (D-2). The Play links
  in `apps/website` (`ConnectGuide.svelte`, `account-destination.ts`),
  `apps/account` (`lib/play.ts`), and
  `packages/spellkave-ui/src/composition/product-navigation.ts` — all
  currently `https://play.spellkave.com/app/` — move to
  `https://play.spellkave.com/` in the same epic (`sk-jay0.5.1.25.4`), not in
  this ADR.
- **Preserve:** no persistent world state is read, written, or migrated. This
  is a hostname and routing change only; `Identity` derivation
  (`BLAKE3(iss|sub)`, ADR-0102 D-2) and seat state are untouched.
- **Reset:** none.
- **Rollback:** revert the `infra/cloudflare` Pulumi change (restores the
  `play.spellkave.com` tunnel CNAME and ingress, removes the
  `world.spellkave.com` CNAME and the `WorkersCustomDomain`) and the
  `apps/play/wrangler.jsonc` route change together. Both are Cloudflare-zone
  state; there is no world-side rollback step.
- **Downtime:** brief downtime during cutover is accepted (no live players,
  operator confirmed 2026-09-15) — see root `CLAUDE.md` "Deployment Stage".
- **Unaffected:** `mcp.spellkave.com`, `api.spellkave.com`, and every
  in-cluster client that already addresses the database by its Kubernetes
  Service name rather than the public hostname — `player-mcp`
  (`SPELLKAVE_MCP_WORLD_URL`, `SPELLKAVE_URL`), the Account API
  (`SPELLKAVE_URL`), and `npc-host` (`SPELLKAVE_URL=http://world:3000`), all
  set in `infra/player-mcp/workloads.ts` — are unchanged by this
  decision. The RUM origin check in `infra/cloudflare/telemetry.ts`
  (`telemetryRumOriginRules`) stays `https://play.spellkave.com`: it gates
  browser telemetry from the Play SPA's own origin, which does not move.

## Rationale

The hybrid origin is the root cause of two independent problems: a public
website returning 404 at its own root, and a web-app deployment shape that
cannot be the same `WorkersCustomDomain` pattern every sibling app uses. Both
resolve at once by giving each concern its own name — `world.spellkave.com`
for the database, matching the in-cluster `world-service.example.test` naming already
in use, and `play.spellkave.com` for the SPA, matching `maps`/`account`/
`admin`/`design`. The CORS research (D-5) removed the one open technical
question — whether splitting origins would require a SpacetimeDB or gateway
change — before this decision was finalized; it does not.

## Consequences

### Positive

- `play.spellkave.com/` serves the Play SPA directly; no more root 404.
- Play's deployment shape matches every other Spellkave app
  (`WorkersCustomDomain` over a Worker root), removing a special case from
  `infra/cloudflare/worker.ts` and `infra/cloudflare/tunnel.ts`.
- The SpacetimeDB origin has a name that says what it is
  (`world.spellkave.com`), decoupled from the web client that happens to be
  its first consumer.

### Negative

- One more public hostname (`world.spellkave.com`) to keep in the tunnel
  ingress, the CNAME set, and any future CORS/WAF review.
- Every existing bookmark, doc, or client pointed at
  `https://play.spellkave.com/app/` breaks with no alias kept (D-2, D-7) —
  accepted only because no live players use it yet.
- `SECURITY.md` and `docs/player-mcp-security.md` describe
  `play.spellkave.com` as "a live public Play WS" / "a public SpacetimeDB
  WebSocket" today; those statements become false the moment this ships and
  must be corrected as part of the doc audit (below).

### Known Gaps

- **G-1:** `SECURITY.md`, `docs/player-mcp-security.md`,
  `infra/player-mcp/workloads.ts:2196`'s "play.spellkave.com still
  originates in the connector" comment, `scripts/ci/smoke-runtime.sh`'s
  `play_origin` smoke target, `infra/cloudflare/README.md`'s "Play Wrangler"
  row (D-2), and the `/app/`-suffixed links in
  `apps/website`/`apps/account`/`packages/spellkave-ui` are not updated by
  this ADR. They are the audit scope of bead `sk-jay0.5.1.25.4`.
- **G-2:** The Pulumi and Worker code changes themselves (tunnel ingress,
  `WorkersCustomDomain`, `wrangler.jsonc` route removal, `worker.ts`
  prefixes) are beads `sk-jay0.5.1.25.2` and `.3`, not this ADR.

## Alternatives Considered

### Alternative A: Keep the hybrid — `play.spellkave.com` on the tunnel plus a narrow `/app*` Worker route

The status quo. Rejected: it is the cause of the problem, not a fix.
`play.spellkave.com/` 404s permanently under this shape, and Play can never
adopt the same `WorkersCustomDomain` pattern as its siblings while the tunnel
also claims the hostname.

### Alternative B: Keep `/app` as a redirect or alias after the split

Preserve `https://play.spellkave.com/app/` as a compatibility redirect to `/`
while moving the SpacetimeDB origin to `world.spellkave.com`. Rejected: no
live players exist on `play.spellkave.com` today (operator, 2026-09-15), so
there is nothing to preserve compatibility for, and every internal link
(`apps/website`, `apps/account`, `packages/spellkave-ui`) is updated in the
same epic. Carrying a redirect and a second code path forward would be
maintenance for a case that cannot occur.

### Alternative C: Give the SpacetimeDB origin a different name than `world.spellkave.com`

Considered names like `db.spellkave.com` or `spacetime.spellkave.com`.
Rejected in favor of `world.spellkave.com` because it matches the existing
in-cluster Service name `world-service.example.test` already used throughout
`infra/player-mcp/workloads.ts` — one name for the same thing at both
layers, rather than a public alias that needs its own translation.

## References

- ADR-0102 (private record) D-5 — Cloudflare Tunnel
  edge, `play.spellkave.com` named as a later tunnel hostname
- ADR-0110 (private record) D-2 —
  `WorkersCustomDomain` + same-origin Account-API proxy pattern, and the
  transport-not-principal rule this ADR's D-3 reuses unchanged
- ADR-0112 (private record) D-5 — public DNS follows
  `liveTunnel`; enumerates `play.spellkave.com` as a tunnel CNAME
- `infra/cloudflare/tunnel.ts`, `infra/cloudflare/worker.ts`,
  `infra/cloudflare/README.md`, `infra/cloudflare/telemetry.ts`
- `apps/play/wrangler.jsonc`, `apps/play/src/worker.ts`,
  `apps/play/src/lib/play-session.ts`
- `infra/player-mcp/workloads.ts` (`worldServiceUrl()` consumers,
  `:2196` NetworkPolicy comment)
- `infra/runbooks/workos-production-cutover.md`
- `scripts/ci/smoke-runtime.sh` (`play_origin`)
- SpacetimeDB 2.10.0 upstream: `crates/client-api/src/routes/mod.rs:84-90`
- Beads: `sk-jay0.5.1.25` (epic), `.25.1`–`.25.5`
