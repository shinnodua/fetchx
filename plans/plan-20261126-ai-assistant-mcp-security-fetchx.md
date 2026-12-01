---
id: PLAN-20261126-ai-assistant-mcp-security-fetchx
type: plan
status: approved
created: 2026-11-26
updated: 2026-11-28
owner: tech-lead
relatedArtifactIds: [PLAN-20261126-ai-assistant-mcp-security, PRD-20261126-ai-assistant-mcp-security, RESEARCH-20261126-ai-assistant-mcp-security, DESIGN-20261126-ai-assistant-mcp-security]
---
# Detailed Plan: AI assistant MCP — Fetchx

## Metadata

- Plan ID: PLAN-20261126-ai-assistant-mcp-security-fetchx
- Parent plan ID: PLAN-20261126-ai-assistant-mcp-security
- PRD ID: PRD-20261126-ai-assistant-mcp-security
- PRD link: [Approved PRD](../../../prds/prd-20261126-ai-assistant-mcp-security.md)
- Design link: [UX Design](../designs/design-20261126-ai-assistant-mcp-security.md)
- Research sources:
  - [RESEARCH-20261126-ai-assistant-mcp-security](../../../research/research-20261126-ai-assistant-mcp-security.md) — current behavior, capability boundaries, credential exfiltration and abuse.
  - [Sprint meeting](../../../meeting-logs/prd-20261126-ai-assistant-mcp-security-sprint-meeting-20261126-1144.md) — scope visibility, approval expiry, compatibility, safe errors and Undo.
- Status: approved
- Created: 2026-11-26
- Last updated: 2026-11-28
- Owner: tech-lead
- Related artifact IDs: [PLAN-20261126-ai-assistant-mcp-security, PRD-20261126-ai-assistant-mcp-security, RESEARCH-20261126-ai-assistant-mcp-security, DESIGN-20261126-ai-assistant-mcp-security]
- Authoring: Delegated fetchx planning agent; materialized and reconciled by chair.

## Parent Overview Plan

[PLAN-20261126-ai-assistant-mcp-security](../../../plans/plan-20261126-ai-assistant-mcp-security.md).

The approved PRD includes all 44 acceptance criteria and the later blocked-action shortcuts amendment. This plan remains draft. Neither PRD approval nor this document establishes runtime isolation, approves implementation, or completes the missing interaction design.

## Platform Responsibility

Fetchx owns the React workspace, Tauri/native agent boundary, first-party MCP integration, local application commands, session policy, credential-use guards, persistence compatibility and user-facing controls.

Desktop macOS and Windows receive the assistant. Shared web code receives credential execution/import/export protections needed for supported clients, without a web MCP assistant.

No new fetchx-service endpoint, model gateway or fetchx-collections change is required by the baseline. Existing proxy and metadata routes must not become assistant tools.

## Research Inputs

- Research brief: [Research](../../../research/research-20261126-ai-assistant-mcp-security.md).
- Platform-specific implications:
  - utils/assistantActionPlan.ts and assistantActionExecutor.ts already separate interpretation from mutation.
  - Existing executor creates a draft then uses current activeTabId to save; updates use updateActiveRequest. Delayed operations need a stable object/revision boundary.
  - hooks/useRequestAssistantController.ts appends input before inference. Sensitive-input checks must precede persistence and transmission.
  - src-tauri/src/ai_agents/cli.rs has fixed CLI selection/process limits, not established filesystem/network/tool isolation.
  - utils/environment.ts returns ordinary environment values in its execution redacted result; it is not a model-safe projection.
  - resolvedRequest.ts substitutes values before execution. Authority must govern both resolution and final sinks.
  - useAutoLoadAbi.ts resolves targets before metadata lookup; AI effects require explicit policy.
  - restApi.ts enables proxy fallback; native reqwest/browser fetch lack explicit protected redirect policy.
  - Existing service proxy follows redirects; frontend pre-send approval cannot control downstream hops.
  - collectionTransfer.ts and workspaceRepositoryFormat.ts serialize request fields; local approval authority must stay out of exports/GitHub.
  - Request sections, response modes and logs exist, but some need typed navigation controls instead of local UI state.
- Source gaps: No qualifying agent/version/platform evidence, selected MCP dependency/transport, provider token budgets, verified credential migration or detailed UX artifact.
- Primary references:
  - [MCP Tools 2025-11-25](https://modelcontextprotocol.io/specification/2025-11-25/server/tools).
  - [MCP Transports 2025-11-25](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports).
  - Reference revision only; no claim this is the latest revision.

## Local Scope

In scope:
- Fixed MCP registry, closed schemas, safe projection and native lifecycle.
- Object-bound commands, revisions, decisions, receipts and idempotency.
- Budget, deadlines, cancellation and conflict-preserving Undo.
- Credential guards independent of AI provenance; migration/import/export compatibility.
- App-owned blocked cards, user-only shortcuts and automated tests/documentation.

Out of scope:
- Agent environment read/write/unlock, request execution, RPC, simulation, signing, wallet connection, sync/export/share or system tools.
- Automatic model access to stored request/response/log content.
- External MCP hosts, third-party server installation, web assistant, backend endpoint changes.
- Commits, deployment and manual/browser verification unless explicitly requested.

## Files And Areas To Inspect

Paths are relative to modules/fetchx.

| Area | Existing seam and purpose |
| --- | --- |
| src/features/workspace/hooks/useRequestAssistantController.ts, requestAssistantControllerTypes.ts | Send lifecycle, transcript, duplicate decisions and mutation wiring |
| src/features/workspace/utils/aiAgentRequest.ts | Legacy parser, normalization and prompt |
| src/features/workspace/utils/assistantActionPlan.ts, assistantActionExecutor.ts | Pure planning and narrow executor; remove active-tab coupling from assistant path |
| src/features/workspace/utils/assistantRequestSearch.ts, assistantRequestDuplicate.ts, assistantCollection.ts | Local matching, ambiguity and duplicate behavior |
| src/features/workspace/components/request/RequestAssistantPanel.tsx, RequestAssistantChat.tsx, LocalAgentConnectionDialog.tsx | Launcher, transcript, composer and connection |
| src/store/assistant/useAiAssistantChatStore.ts, useAiAssistantStore.ts | Preserve preferences/transcript without expanding context |
| src/store/workspace/useWorkspaceStore.ts, draftActions.ts, requestActions.ts, collectionActions.ts, tabActions.ts | Object mutation/persistence/Undo dependencies |
| src/features/workspace/types.ts | Request/collection model |
| src/features/workspace/WorkspacePage.tsx; request/settings and response components | Navigation/effect policy |
| src/features/workspace/hooks/useRequestRunner.ts, useRunRestRequest.ts, useRunContractRequest.ts, useWorkspacePublicClient.ts | Manual execution and custom RPC |
| src/features/workspace/hooks/useAutoLoadAbi.ts, useWorkspaceRemoteSync.ts | Metadata/sync side effects |
| src/features/workspace/utils/environment.ts, resolvedRequest.ts | Trusted resolution |
| src/store/environment/useEnvironmentStore.ts, src/store/rpc/useRpcStore.ts | Protected data, never model context |
| src/services/platform/platform.ts, types.ts, index.ts | Bridge contracts |
| src-tauri/src/ai_agents/; src-tauri/src/lib.rs | Runtime selection/native registration |
| src/services/api/httpClient.ts, restApi.ts, nativeClient.ts, proxyClient.ts | Direct/native/proxy enforcement |
| src-tauri/src/http/client.rs, types.rs, mod.rs | Native redirect/credential policy |
| src/features/workspace/utils/requestImport.ts, postmanCollectionImport.ts, collectionTransfer.ts, requestExport.ts, workspaceRepositoryFormat.ts | Incoming authority reset/export formats |
| src/services/github/githubWorkspaceService.ts | Remote serialization |
| docs/features/workspace/ai-request-assistant.md, docs/README.md | Feature documentation |

Follow canonical .agent/skills: feature architecture, fetch only in services, files under 400 lines, exact dependency pins, Flamingo barrel imports and tests for behavior changes.

## Expected Code Changes

New names below are planning targets, not files already present.

### Domain contracts and policy

Create focused feature modules for policy, schemas, projections, commands and decisions; side effects remain services, persistent shared state remains stores.

Use one reviewed wire-schema source with generated or mechanically checked TypeScript/Rust bindings; exact generation dependency is a gate. Define:
- Session: task/workspace/epoch, granted capability, qualified profile/version, deadline.
- Object capability: opaque handle, locally held actual ID, allowed operations and expected revision.
- Tool envelope: fixed name, closed bounded schema, host-issued operation ID.
- Safe result: fixed outcomes/handles/minimal structure; never raw snapshot.
- Receipt: committed object/revision and local inverse, separate from model projection.
- Pending decision: exact task/workspace/object/revision/operation, one use/expiry.
- BlockedAction: fixed reason/unfinished step and enum user destinations.
- CredentialBinding: local destination/slot/use authority, never model-facing.
- Side-effect context: explicit user/assistant origin and permitted external effects.

Reject unknown fields/tools, oversized/deep inputs, cross-workspace handles, stale revisions and forged IDs before mutation.

### MCP host/server and runtime

Implement initialization, protocol negotiation, capabilities, tools/list, tools/call, structured result/error bounds and cancellation. Candidate is bounded internal JSON-RPC between native host and first-party server; pass conformance tests. A renamed legacy action switch is insufficient. If a reviewed SDK requires stdio helper, revise transport before implementation; no local HTTP listener by default.

Native host owns lifecycle, inference adapter, tool registry, quota, decisions and model-bound projection. Renderer command adapter uses explicit IDs/generations; no generic invoke/store access.

Admission binds agent/provider/version/platform/protocol/endpoints/resource policy to evidence. Existing CLI preferences stay visible but unqualified profiles cannot run the new assistant. No fallback to full-access CLI.

Do not declare localhost, Ollama or OpenAI-compatible HTTP isolated merely from protocol/address. Establish denied app/user storage, ambient credentials, shell/browser/other MCP access; essential runtime resources must be bounded. No qualifying profile means unavailable.

### Domain execution and context

Allow context, collection aliases, bounded local search, open request, create/patch draft, supplied-cURL parse, create collection/save draft, show sections/existing response/log/search.

Cancel/revoke/Undo and sensitive-manager shortcuts are host/user controls, not model authority. Replace assistant use of updateActiveRequest/post-create activeTabId with explicit object operations returning created ID/revision. Save that object even if user changes tabs.

Search/duplicate data stays local; model receives handles/aliases; picker displays masked local data without selected-label replay. Patch fields individually: protected/missing means preserve, not redaction-marker replacement. No raw RequestItem/store output.

### Session, decisions, quotas and cancellation

State machine: ready → running → waiting-for-user → running only with fresh authority/revision. Completed/stopped/expired/disconnected/revoked/failed are terminal.

Wait max five minutes, no model calls. Stop/clear/revoke/disconnect/agent-workspace switch/relevant edits invalidate pending decisions. Verify epoch before every late reply/acknowledgement/UI decision.

Use PRD budgets:
- One active task/current workspace.
- Per turn: 12 tool attempts, 10 committed object changes, 3 actual UI transitions, 5 new objects.
- Per workspace rolling 60 seconds: 30 attempts, 20 committed changes, 10 new objects.
- Search 20/page, 40 total.
- Active processing 120 seconds excluding user wait.
- Results 64 KiB each, 256 KiB total plus depth/string/array bounds.
- Provider input/output token/context caps must be concrete before implementation.

Reserve whole combined-call mutation/creation cost before first write. Rejected/failed attempts consume call budget; commits consume object budget, release unused reservations. No quota-caused partial command; multi-command task can report exact partial success.

Counters survive reconnect/workspace round-trips; do not auto-split/restart to bypass. Stop reflects within one second; do not promise upstream billing cancellation without evidence.

Undo uses exact receipts/current revisions/dependencies. AI-created collection with later user additions is a conflict, never blind deletion.

### Credential authority and migration

Separate a versioned local binding ledger from exported request/remote content. Key local authority by workspace/object/protected slot and approved destination/use, verified against current revision/config. Do not expose IDs, hashes, lengths or other secret-derived properties to model.

Approval is not portable. Import/repository pull/duplicate transformations cannot import authority. Provenance alone cannot trigger protection: all environment substitution/protected attachment must pass checks even after AI marker removal or guessed placeholder.

Migration:
1. Preserve requests/drafts/preferences/transcript.
2. Create local ledger with no auto-grant for imported/unverifiable protected content.
3. Preserve known unrelated manual behavior only where authority can be established; missing AI marker proves nothing.
4. Require trusted local review for missing/invalid/altered/unrecognized protection.
5. Invalidate on destination/slot/scheme/port/network/recipient/RPC/relevant version changes.
6. Export no active approvals; block unsafe legacy protected export or inert template without credential/reference.
7. Keep ledger out of GitHub snapshots/digests.
8. State supported client/version boundary; old unsupported clients are outside guarantee.

Exact schema, known-manual classification and migration fixtures remain gate. Do not claim arbitrary hardcoded-secret detection from heuristics alone.

### Execution and transport matrix

Check authority before protected resolution, after final destination construction and at every sink. These apply to later manual Send; AI still has no execution tool.

| Path | Baseline enforcement |
| --- | --- |
| Desktop native HTTP | Explicit reqwest redirect:none for protected sends; validate destination/slot before send. Return redirect for local review, never auto-forward. |
| Browser direct HTTP | Protected fetch uses redirect:error; no automatic credential-bearing hop. Fail closed if browser constraints prevent required enforcement. |
| Browser CORS fallback | Disable for protected traffic: existing service follows redirects, app cannot control later hops. Existing sensitive-field confirmation is not binding authority. |
| Manual proxy without protected data | Existing flow may remain; never an assistant tool. |
| Contract/READ/WRITE/SEND/simulate | Validate protected args/target/custom RPC before resolver/client/execution; no model-driven calls/sign/connect. |
| ABI metadata | AI effects cannot resolve environment and trigger lookup; gate hook/helper paths. |
| Sync/export | AI cannot initiate; later user operations retain serialization protection and no local approval export. |

Transport choices derive from trusted local policy context, not a model-set ApiRequest flag. A new redirect destination needs separate user review. Protected proxy redirects, if later mandatory, require separately scoped service work and plan, not silently included here.

RPC credentials must not leak through client construction, selection, diagnostics or UI readback. Use fixed safe error envelopes.

### First-party UI and user shortcuts

Focused Flamingo components: scope/agent/revoke, step list, decisions/duplicates, credential review, blocked card, summary/Undo, composer preflight. Keep feature architecture and existing field primitives.

Cards have fixed app reasons and enum destinations, max two buttons. Markdown/HTML/model URLs cannot create executable controls. User-only destinations: general environment/RPC/agent/workspace manager; identified request review; existing response/log; valid credential review.

Direct user gesture only. No prefill names/secrets from chat, selecting/changing environment, unlocking/saving/sending/sync/sign/delete/connect/auto-confirm. No safe UI means text guidance. Validate workspace/object/app permission/view at each click; old cards never switch workspace implicitly.

Closing manager never returns content, selected environment, lock/save status to model, resumes inference or marks blocked step completed. Terminal task stays terminal even when user opens a manager.

Move detected-secret preflight before appendMessage/analytics. Safe local warning only; user removes/replaces; do not copy secret to other UI. Mixed tasks finish independent permitted work, dependent work remains blocked; summary distinguishes created draft from unperformed secret save.

Compact layout preserves Stop/decisions/Undo; restore focus, restrained live regions/no continuously announced countdown. Transcript cannot load remote assets or execute scripts.

## Implementation Steps

1. Close gates: runtime/platform matrix, MCP transport/schema dependencies, provider budgets/cancellation, credential migration/transport and UX handoff.
2. Add pure contracts/policy and mechanically checked native bindings with adversarial fixtures.
3. Implement native lifecycle + MCP protocol adapter; init/discovery/call/results/cancel tests before live inference.
4. Add inference adapter/admission; remove automatic fallback to full-access CLI for new assistant.
5. Implement object-bound commands/revisioned receipts; migrate legacy action path and preserve duplicate behavior.
6. Add budgets/reservations/idempotency/decisions and race/cancel tests.
7. Add credential ledger/migration and guards at HTTP/native/browser/fallback/RPC/metadata/import/export/GitHub sinks; shared web guard without web assistant.
8. Add scope/revoke/progress/decisions/Undo and typed navigation, blocked cards/user-only dispatcher.
9. Composer preflight before persistence; preserve old transcript without promoting context; test every failure output.
10. Validate AC1–44, update docs/root mapping; do not commit/deploy/release.

## Dependencies

- Approved PRD and draft parent plan.
- Reviewed schema source for React/Rust; exact library/crate pins verified before installation.
- Runtime qualification per agent/version/platform; none currently declared qualified.
- UX artifact covering scope/revoke, duplicate, expiry/review, blocked cards, Stop/Undo/compact behavior.
- Existing manual APIs for regression fixtures; no new backend stage.
- Preserve existing user edits; no reset or blanket unrelated formatting.

## Acceptance Coverage And Validation

| PRD criteria | Planned evidence |
| --- | --- |
| AC1–2 | Collection + three drafts + save + Body; legacy action parity; run/send review-only |
| AC3 | cURL file/substitution fixtures; no shell/filesystem |
| AC4–5 | Local ambiguity picker, exact target/revision, header patch preserves protected fields |
| AC6–7 | Typed section/response/log navigation without readback/execute |
| AC8 | Malicious tool-name/field corpus, native admission |
| AC9–10 | Canary egress across context/results/error/history/telemetry/keys/names/URLs/args, ordinary/sensitive variables |
| AC11–13 | Binding change/guessed placeholder/redirect matrix/ABI/sync effects |
| AC14–16 | Qualification, hostile content, forged caller/object/approval/concurrent edits |
| AC17–18 | Reservations, continuity, retry/idempotent acknowledgements |
| AC19–20 | Stop/late rejection and inverse dependency conflicts |
| AC21–22 | Exact partial summary and context invalidation |
| AC23–24 | Safe renderer/accessibility/focus/states automated tests |
| AC25–26 | Legacy/import/restart/export fixtures and runtime evidence labels |
| AC27–28 | Scope/revoke and one-use 5-minute decisions with fake clock |
| AC29–30 | Local picker vs projection; uniform policy failure/oracle tests |
| AC31–34 | Combined-call rejection, continuity, parent Undo, compact/errors/hidden network |
| AC35–36 | Env/secret writes denied; manager opens only, no prefill/unlock/mutation |
| AC37–38 | Every destination review-only; fake CTA/URL/replay rejected |
| AC39–40 | Manager has no protected model outcome; old cards never retarget/resume |
| AC41–42 | Mixed partial summary and pre-persist secret preflight |
| AC43–44 | Shortcut keyboard/focus; no authority/budget/approval resurrection |

Protocol harness uses deterministic fake inference and bounded transport, both benign/malicious proposals. Canary tests use synthetic values only.

Collect automated macOS/Windows evidence for denied filesystem/ambient data/network/other tools, process lifecycle and cancellation before release. Policy unit tests alone cannot qualify runtime. No manual/browser verification unless requested; no product tests or runtime-security claim in this documentation-only task.

## Validation Commands

Run from modules/fetchx after implementation:
- bun run convention:check --strict
- bun run test
- bun run lint:fix
- bun run lint
- bun run build
- cargo test --manifest-path src-tauri/Cargo.toml
- Platform native compilation/CI for macOS/Windows.

Run workspace root after artifacts: bun run workspace:check.

Use neighboring test/ folders and focused Rust feature tests. Targeted checks during development, full required checks after stabilization. Before dependency changes read package-installation skill and pin exactly; none installed in planning.

## Risks

- Arbitrary external CLI/local service is not qualified by protocol; unverified remains unavailable.
- Provenance-only binding bypass via stripping marker; check every sink.
- Redirect visibility differs; protected fallback stays disabled without coordinated service design.
- Cannot detect every secret in arbitrary text; minimize readback/fail closed, no perfect-detection claim.
- Legacy compatibility may require local review; preserve data and explain.
- Keys/names/paths can contain secrets; build safe DTOs and fixed errors.
- Shortcut accepting model URL/prefill/side effect becomes confused deputy; keep enum/user-only.
- Late native/renderer result must not restore terminal task.
- UX artifact missing; approval does not make it complete.

## Open Questions

None. Resolved via Gates 1–5:
1. Qualifying runtime profiles: `http:ollama` (`ollama-chat`) and `http:lm-studio` (`openai-chat`) via Fetchx-owned inference-only loop (`http:fetchx-local-agent` only when updated to structured inference-only turns). All `cli:*` profiles in `cli.rs` remain `qualified: false` (`Unisolated CLI — runs on host machine`) and disabled by default; per Option B, a `cli:*` profile can run the Fetchx MCP turn loop only with explicit per-agent user opt-in (`allowUnisolatedCli: true`) after acknowledging the unisolated warning.
2. MCP transport & schema dependencies: internal bounded JSON-RPC 2.0 (MCP `2025-11-25`) over in-process Rust channel + Tauri IPC using existing pinned `serde = "=1.0.228"`, `serde_json = "=1.0.150"`, and `typescript: "6.0.2"` with shared cross-language fixture corpus; zero new dependencies.
3. Provider budgets: `http:ollama`/`http:lm-studio` max input 24,000 chars, max output 2,048 tokens, 1 MiB body cap, 12 iterations, 1 malformed JSON retry, 3s/45s HTTP timeout, 120s active cap, `Arc<AtomicBool>` + `epoch` cancellation.
4. Credential ledger & transport matrix: `useCredentialBindingStore` (`schemaVersion: 1`), `fetchx >= 0.1.11`, `reqwest` `Policy::none()`, browser `redirect: 'error'`, disabled protected proxy fallback, `SideEffectContext` gates.
5. UX handoff: [design-20261126-ai-assistant-mcp-security.md](../designs/design-20261126-ai-assistant-mcp-security.md).
3. Concrete per-profile token/context budgets and cancellation/timeout semantics?
4. Exact ledger/migration and known-manual authority, including hardcoded protected slots/form-data without heuristic-only guarantees?
5. Prove protected manual flows work with no auto-redirect/no proxy fallback; if evidence forces service changes, create coordinated service plan before proceeding.
6. Reviewed UX handoff for blocked cards and accepted interaction states?

These are evidence/design tasks, not requests for credentials or unresolved product intent. Do not approve this plan or begin implementation while decision-critical gates remain unresolved.
