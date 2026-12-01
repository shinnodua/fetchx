---
id: PLAN-20261129-external-mcp-bridge-fetchx
type: plan
status: approved
created: 2026-11-29
updated: 2026-11-29
owner: tech-lead
relatedArtifactIds: [PLAN-20261129-external-mcp-bridge, PRD-20261129-external-mcp-bridge, RESEARCH-20261129-external-mcp-bridge, DESIGN-20261129-external-mcp-bridge]
---
# Detailed Plan: External MCP Bridge for Fetchx Desktop — Fetchx

## Metadata

- Plan ID: PLAN-20261129-external-mcp-bridge-fetchx
- Parent plan ID: PLAN-20261129-external-mcp-bridge
- PRD ID: PRD-20261129-external-mcp-bridge
- PRD link: [Approved PRD](../../../prds/prd-20261129-external-mcp-bridge.md)
- Design link: [UX Design](../designs/design-20261129-external-mcp-bridge.md)
- Research sources:
  - [RESEARCH-20261129-external-mcp-bridge](../../../research/research-20261129-external-mcp-bridge.md) — loopback HTTP `/mcp`, `fetchx-mcp` `stdio` bridge, `0600` discovery file, Tauri event/command bridge, and security controls.
- Status: approved
- Created: 2026-11-29
- Last updated: 2026-11-29
- Owner: tech-lead
- Related artifact IDs: [PLAN-20261129-external-mcp-bridge, PRD-20261129-external-mcp-bridge, RESEARCH-20261129-external-mcp-bridge, DESIGN-20261129-external-mcp-bridge]

## Parent Overview Plan

[PLAN-20261129-external-mcp-bridge](../../../plans/plan-20261129-external-mcp-bridge.md).

## Platform Responsibility

`fetchx` (`desktop-app` and `frontend`) owns the entire External MCP Bridge implementation:
- Rust Tauri backend (`src-tauri/`): loopback HTTP JSON-RPC 2.0 server, `McpServer` integration, OS CSPRNG 256-bit Bearer token lifecycle, `~/.fetchx/mcp-bridge.json` (`0600`) management, Tauri commands/events, and the `fetchx-mcp` `stdio` companion binary.
- React/TypeScript frontend (`src/`): platform IPC wrappers, `useExternalMcpBridge` listener hook (`ScopeGrant`, `dispatchAllowedMcpToolCall`, `executeMcpToolBatch`, `Undo`), and Flamingo UI (`LocalAgentConnectionDialog`, `ExternalMcpBridgeTab`, `RequestAssistantPanel`).

`fetchx` (`web`) is unaffected (bridge controls render a desktop-only guard when `!isDesktop`). `fetchx-service` and `fetchx-collections` are unaffected.

## Research Inputs

- Research brief: [Research](../../../research/research-20261129-external-mcp-bridge.md).
- Platform-specific implications:
  - `src-tauri/src/ai_agents/mcp.rs` already implements `McpServer` (`MCP_PROTOCOL_VERSION = "2025-11-25"`, `P0_TOOLS` 14 tools, `handle_request`, `validate_tool_call`, `check_value_bounds`, `record_tool_output_bytes`).
  - `src-tauri/Cargo.toml` already pins `serde = "=1.0.228"`, `serde_json = "=1.0.150"`, `tauri = "=2.11.3"`, and `reqwest = { version = "=0.13.4", features = ["form", "json", "rustls"] }`. Zero new unpinned dependencies are needed.
  - `src/store/assistant/mcpToolHandlers.ts` (`dispatchAllowedMcpToolCall`) and `mcpToolRunner.ts` (`executeMcpToolBatch`) already handle `SafeContext`, `ScopeGrant` (`TOOL_REQUIRED_CAPABILITY`), rolling budgets (`TOOL_BUDGET_COST`), `SideEffectContext`, and `UndoEntry`.
  - `src/features/workspace/components/request/LocalAgentConnectionDialog.tsx` and `RequestAssistantPanel.tsx` are the exact UI integration seams specified in `DESIGN-20261129-external-mcp-bridge`.

## Local Scope

In scope:
- `src-tauri/src/ai_agents/mcp_bridge.rs` + `mod.rs` + `src-tauri/src/lib.rs` (bridge state, 5 Tauri commands, exit cleanup, unit tests).
- `src-tauri/src/bin/fetchx_mcp.rs` + `src-tauri/Cargo.toml` (`[[bin]] name = "fetchx-mcp"`).
- `src/services/platform/types.ts` + `src/services/platform/platform.ts`.
- `src/features/workspace/hooks/useExternalMcpBridge.ts` + `test/useExternalMcpBridge.test.ts`.
- `src/features/workspace/components/request/ExternalMcpBridgeTab.tsx`, `LocalAgentConnectionDialog.tsx`, `RequestAssistantPanel.tsx` + component tests.
- `docs/features/workspace/ai-request-assistant.md` + root mapping in `docs/fetchx/features/workspace/ai-request-assistant.md`.

Out of scope:
- Adding any new unpinned Cargo or npm dependencies.
- Exposing `environment.*`, `execution.*`, `system.*`, or `account/remote` tools.
- Web build (`!isDesktop`) listener or multi-window multiplexing.

## Files And Areas To Inspect

Paths are relative to `modules/fetchx`:

| Area | Existing seam and purpose |
| --- | --- |
| `src-tauri/Cargo.toml` | Add `[[bin]] name = "fetchx-mcp" path = "src/bin/fetchx_mcp.rs"` without new unpinned deps |
| `src-tauri/src/ai_agents/mcp.rs` | Reuse `McpServer`, `P0_TOOLS`, `JsonRpcRequest`, `JsonRpcResponse`, `validate_tool_call`, `record_tool_output_bytes` |
| `src-tauri/src/ai_agents/mod.rs` | Export `ExternalMcpBridgeManager` and register the 5 Tauri commands |
| `src-tauri/src/ai_agents/types.rs` | Add `ExternalMcpBridgeStatus` and `SubmitExternalMcpToolResultInput` |
| `src-tauri/src/lib.rs` | `.manage(ai_agents::ExternalMcpBridgeManager::new())`, register commands, and clean up `~/.fetchx/mcp-bridge.json` on app exit |
| `src/services/platform/types.ts`, `platform.ts` | Expose 5 Tauri commands + `listenExternalMcpToolCall` |
| `src/store/assistant/mcpToolHandlers.ts`, `mcpToolRunner.ts` | Reuse `dispatchAllowedMcpToolCall` and `executeMcpToolBatch` |
| `src/features/workspace/components/request/LocalAgentConnectionDialog.tsx` | Upgrade to Flamingo `Tabs` (`local-agents` \| `external-mcp`) |
| `src/features/workspace/components/request/RequestAssistantPanel.tsx` | Add `MCP :<port>` badge and `External MCP` activity + `Undo` card |
| `docs/features/workspace/ai-request-assistant.md` | Document External MCP Bridge setup, security boundary, and `fetchx-mcp` |

## Expected Code Changes

### 1. Rust Loopback HTTP MCP Bridge (`src-tauri/src/ai_agents/mcp_bridge.rs`)
- **State & Lifecycle**:
  - `ExternalMcpBridgeManager` managed via `tauri::Builder::manage(...)`. Disabled by default (`enabled: false`, `port: None`, `epoch: 0`).
  - `enable(app_handle)`:
    - Binds `std::net::TcpListener::bind("127.0.0.1:0")` (ephemeral free loopback port).
    - Generates a 256-bit (32-byte) hex Bearer token using OS CSPRNG (`std::fs::File::open("/dev/urandom")` on Unix; `BCryptGenRandom` FFI on Windows) — zero new Cargo dependencies.
    - Increments `epoch`, writes `~/.fetchx/mcp-bridge.json` atomically (`0600` on Unix via `std::os::unix::fs::PermissionsExt`; user-only ACL / restrictive file creation on Windows) with `{ url, token, pid, protocolVersion: "2025-11-25", createdAt }`.
    - Spawns accept loop thread / `tauri::async_runtime::spawn_blocking` handling HTTP/1.1 connections.
  - `disable()` & app exit hook (`RunEvent::Exit` / `ExitRequested` cleanup):
    - Sets `enabled = false`, increments `epoch`, drops/aborts all pending `sync_channel` / `oneshot` tool-call waiters, closes listener, and removes `~/.fetchx/mcp-bridge.json`.
  - `rotate_token()`:
    - Generates fresh 256-bit hex token, increments `epoch`, aborts pending waiters, atomically rewrites `~/.fetchx/mcp-bridge.json` (`0600`), and returns updated `ExternalMcpBridgeStatus`.
- **HTTP Request Validation (before JSON-RPC parsing)**:
  - Only `POST /mcp` is accepted (`405` / `404` otherwise).
  - Body size capped at `256 * 1024` bytes (`413 Payload Too Large` if exceeded).
  - `Host` header must match `127.0.0.1:<port>` or `localhost:<port>` (`403` otherwise).
  - `Origin` header: if present, must be strictly `http://127.0.0.1:<port>` or `http://localhost:<port>` (or rejected if any external/browser origin, blocking CSRF and DNS rebinding with `403`).
  - `Authorization: Bearer <token>` must match active token using constant-time byte comparison (`401` otherwise; query-string tokens rejected).
- **JSON-RPC 2.0 Dispatch**:
  - Uses `McpServer` (`mcp.rs`) for `initialize`, `notifications/initialized` (returns `204 No Content`), `notifications/cancelled` (returns `204 No Content`), `tools/list` (returns 14 `P0_TOOLS`), and `tools/call`.
  - For `tools/call`: validates tool name & arguments via `mcp::validate_tool_call`, creates `(requestId, operationId)` with `mpsc::sync_channel(1)`, emits Tauri event `mcp-external-tool-call` (`{ requestId, operationId, name, arguments }`), and awaits `recv_timeout(Duration::from_secs(30))` populated by `submit_external_mcp_tool_result`. Enforces `record_tool_output_bytes` before returning JSON-RPC response.
- **Tauri Commands** (`ai_agents/mod.rs` + `lib.rs`):
  - `get_external_mcp_bridge_status`
  - `enable_external_mcp_bridge`
  - `disable_external_mcp_bridge`
  - `rotate_external_mcp_bridge_token`
  - `submit_external_mcp_tool_result`

### 2. Companion `stdio` Bridge Binary (`src-tauri/src/bin/fetchx_mcp.rs`)
- Registered in `src-tauri/Cargo.toml` as `[[bin]] name = "fetchx-mcp" path = "src/bin/fetchx_mcp.rs"`.
- Parses optional `--url <url>` and `--token <token>` CLI flags; otherwise reads `~/.fetchx/mcp-bridge.json`.
- Reads newline-delimited JSON-RPC 2.0 lines from `stdin`, skips blank lines, and forwards each line via `reqwest::blocking::Client` (or `reqwest` with `rustls`) `POST <url>` with `Content-Type: application/json` and `Authorization: Bearer <token>`.
- Skips writing to `stdout` when HTTP response is `204` or `202` with empty body (JSON-RPC notifications).
- On connection refused, missing discovery file, or `401`/`503`, emits a valid JSON-RPC 2.0 error object on `stdout` (extracting `id` if present in the input JSON) without panicking or leaking the Bearer token.

### 3. Frontend Platform Bridge & Listener Hook
- `src/services/platform/types.ts` & `platform.ts`:
  - Add `ExternalMcpBridgeStatus`, `ExternalMcpToolCallEvent`, `SubmitExternalMcpToolResultInput`.
  - Add `getExternalMcpBridgeStatus`, `enableExternalMcpBridge`, `disableExternalMcpBridge`, `rotateExternalMcpBridgeToken`, `submitExternalMcpToolResult`, and `listenExternalMcpToolCall`.
- `src/features/workspace/hooks/useExternalMcpBridge.ts`:
  - Subscribes to `listenExternalMcpToolCall` when `isDesktop` and bridge is enabled.
  - Verifies active workspace `ScopeGrant` (for `activeWorkspaceId`) and bridge enablement before running any tool; if ungranted, returns a `BlockedAction` / safe error via `submitExternalMcpToolResult` without mutating `useWorkspaceStore`.
  - Executes tool call through `dispatchAllowedMcpToolCall` / `executeMcpToolBatch` (enforcing `SafeContext`, `P0_TOOLS`, `SideEffectContext`, rolling budgets, and `UndoEntry`).
  - Submits result via `submitExternalMcpToolResult` and records `lastExternalMcpActivity` + `UndoEntry` for `RequestAssistantPanel` (scoped to `workspaceId`, cleared on workspace switch).

### 4. Flamingo UI Controls & Activity/Undo Integration
- `src/features/workspace/components/request/ExternalMcpBridgeTab.tsx`:
  - Flamingo `Card`, `Switch`, `Badge`, `Input` (`density="sm"`), `Button` (`size="sm"`), `Tabs` (`codex` | `generic`), and `Alert` per `DESIGN-20261129-external-mcp-bridge`.
  - Desktop guard (`!isDesktop` disables controls and shows `Alert`).
  - Masked Bearer token with `Reveal`/`Hide`, `Copy` (`aria-live="polite"`), `Rotate Token`, and auto-remask on dialog close.
  - Copyable Codex `~/.codex/config.toml` and Generic MCP JSON (`fetchx-mcp` / HTTP) snippets, plus `P0_TOOLS` vs blocked capabilities security `Alert`.
- `src/features/workspace/components/request/LocalAgentConnectionDialog.tsx`:
  - Upgrade to Flamingo `Tabs` (`local-agents` | `external-mcp`) with optional controlled `activeTab` prop.
- `src/features/workspace/components/request/RequestAssistantPanel.tsx`:
  - Display `MCP :<port>` clickable badge in Agent & Scope strip when enabled.
  - Display compact `External MCP` activity `Card` with `Open` and conflict-checked `Undo` button.

### 5. Documentation & Root Mapping
- Update `modules/fetchx/docs/features/workspace/ai-request-assistant.md` with External MCP Bridge section (`fetchx-mcp`, loopback security model, `ScopeGrant`, `Undo`).
- Ensure root mapping `docs/fetchx/features/workspace/ai-request-assistant.md` exists and links cleanly.

## Implementation Steps

1. Implement `src-tauri/src/ai_agents/mcp_bridge.rs`, update `types.rs`, `mod.rs`, and `lib.rs` (including exit cleanup), and write Rust unit tests for HTTP security checks, CSPRNG token generation/rotation, `0600` discovery file lifecycle, and `McpServer` dispatch.
2. Add `src-tauri/src/bin/fetchx_mcp.rs` and `[[bin]]` target in `Cargo.toml`, plus unit tests for `stdin`/`stdout` JSON-RPC framing, notification handling, and error responses.
3. Update `src/services/platform/{types.ts,platform.ts}` and implement `useExternalMcpBridge.ts` + `test/useExternalMcpBridge.test.ts`.
4. Implement `ExternalMcpBridgeTab.tsx`, update `LocalAgentConnectionDialog.tsx` and `RequestAssistantPanel.tsx`, and add component tests.
5. Update `modules/fetchx/docs/features/workspace/ai-request-assistant.md` and root mapping, then run all verification commands.

## Dependencies

- Approved `PRD-20261129-external-mcp-bridge`, `DESIGN-20261129-external-mcp-bridge`, and `PLAN-20261129-external-mcp-bridge`.
- Zero new unpinned Cargo or npm dependencies.

## Acceptance Coverage And Validation

| PRD criteria | Planned evidence |
| --- | --- |
| AC1 | Rust + UI tests verifying bridge is `Off` on startup, no port bound, no `~/.fetchx/mcp-bridge.json` |
| AC2 | Rust test verifying `127.0.0.1:<port>` bind, 256-bit hex token, and `0600` discovery file |
| AC3 | Rust HTTP tests verifying `401`/`403`/`413` on bad/missing Bearer token, query-string token, bad `Origin`, bad `Host`, or >256 KiB body |
| AC4 | `fetchx_mcp` unit tests for `stdin`/`stdout` JSON-RPC forwarding, `204` skip, `--url`/`--token`, and unreachable error |
| AC5 | Rust tests verifying `tools/list` returns 14 `P0_TOOLS` and rejects `environment.*`/`execution.*`/`system.*`/unknown tools |
| AC6 | `useExternalMcpBridge` + UI tests verifying `mcp-external-tool-call` -> `dispatchAllowedMcpToolCall` -> `submit_external_mcp_tool_result` + `UndoEntry` |
| AC7 | Tests verifying `ScopeGrant`, `SafeContext`, `CredentialBinding`, rolling budgets, and canary secret non-leakage |
| AC8 | Rust + UI tests verifying `Rotate Token` and `Disable` invalidate old tokens/epochs, abort pending calls, and delete/rotate discovery file |
| AC9 | `Cargo.toml` / `package.json` diff check + full `convention:check --strict`, `test`, `lint`, `build`, `cargo test` pass |

## Validation Commands

Run from `modules/fetchx`:
- `bun run convention:check --strict`
- `bun run test`
- `bun run lint`
- `bun run build`
- `cargo test --manifest-path src-tauri/Cargo.toml`

Run from workspace root:
- `bun run workspace:check`

## Risks

- **Stale discovery file on crash**: Mitigated by `pid` field, exit cleanup, and graceful JSON-RPC error in `fetchx-mcp`.
- **CSRF / DNS rebinding**: Mitigated by `Off` default, constant-time 256-bit Bearer auth, `Host` check, and `Origin` rejection.
- **Stalled WebView / late tool results**: Mitigated by 30s timeout and monotonic `epoch` check.

## Open Questions

None.
