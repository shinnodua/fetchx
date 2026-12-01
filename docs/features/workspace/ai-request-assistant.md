# AI Request Assistant

The AI request assistant lets desktop users chat with a local AI agent to create and organize request drafts and collections.

## User Flow

The workspace includes a prominent bottom-left AI Assistant launcher. Opening it shows the request assistant panel above the footer. The panel uses a Flamingo-tinted, translucent surface with distinct header and composer bands, so it remains visually separate from the request workspace in light and dark themes. It scales and fades in from the launcher, then reverses that motion when dismissed; reduced-motion preferences disable the transition:

- If no agent is connected, the panel shows a connect action.
- Connect opens a dedicated local-agent dialog and runs discovery through the desktop platform bridge.
- The assistant panel is hidden while the connection dialog is open, then returns when the dialog closes.
- The dialog lists supported localhost model services. The user explicitly connects one.
- When managing a connected agent, the dialog always offers **Use agent default model** as its first choice. It dynamically loads any additional available models from Ollama and OpenAI-compatible local services.
- Model loading shows a clear in-dialog status. React Query caches each agent's discovered models for five minutes, deduplicates concurrent lookups, and retries a transient discovery failure once.
- Refresh repeats detection after the user installs, signs in to, or starts a local agent.
- The selected agent is remembered across app restarts. Opening the assistant refreshes local discovery and restores the selection only when that agent is still available.
- Empty, loading, failure, and web-only states explain what the user should do next.
- When one or more agents are discovered, the user can switch or manage the connected agent and chat.
- The Manage control matches the compact Agent selector height, keeping the connected-agent controls visually aligned.
- Sending immediately adds the user message and an in-progress chat message with a motion-reduced-safe spinning processing icon, disables the composer, and keeps the interface responsive while Rust contacts the selected local HTTP service or explicitly selected installed CLI on a background blocking worker. A CLI retains the permissions configured by its own product, so users should connect only a CLI they trust.
- Chat bubbles wrap long unbroken text, including request URLs, inside the assistant panel.
- Reopening the assistant scrolls the conversation to its newest message.
- Chat history is stored locally across app restarts until the user clears it from the assistant panel. Clearing history requires confirmation, temporarily hides the assistant panel for visibility, and leaves requests, collections, and the selected agent unchanged.
- Creating a request closes the assistant so the new draft is visible. Assistant-created and assistant-opened requests are always drafts for the user to review; they never run automatically.
- When a create or send prompt produces a URL that already belongs to an existing request or unsaved draft, the assistant pauses and asks whether to update that request or create another one. Matching canonicalizes URL query strings and cURL commands, so equivalent cURL requests are recognized. Updating opens the matched request in the workspace and applies the agent's draft there.
- The assistant can create a collection, create a collection with a request already saved inside it, create a request in an existing collection, or save the active request into a named collection.
- Users can ask the assistant to search saved requests by keyword. The assistant fills the Collections sidebar search field and expands the sidebar so matching results are visible.
- Users can ask the assistant to open a saved request by its name or target keyword. A request described as “run” is still opened for review only; the user must use the normal Run control to execute it.
- Agent replies are parsed into a structured request or collection action.
- `create_request` opens a request draft with `addCustomRequest`, then saves it when a collection is named.
- `update_request` patches the active draft with `updateActiveRequest`.
- `create_collection` creates the named collection.
- `create_collection_with_request` creates the collection and saves its new request into it.
- `save_request_to_collection` saves the active request into the named collection.
- `search_requests` fills and activates the Collections sidebar search using `search.keyword`.
- `open_request` opens the best saved request matching `search.keyword`.
- `run_request` opens the best saved request matching `search.keyword` for review only.
- `none` leaves the workspace unchanged and shows the agent message.

## Implementation Boundaries

The assistant keeps model interpretation separate from application mutations:

- `useRequestAssistantController` owns local-agent discovery, sending, pending-message lifecycle, duplicate decisions, and user-facing outcomes.
- `RequestAssistantChat` owns only the launcher, while `RequestAssistantPanel` renders the connected panel, transcript, composer, and dialogs.
- `createAssistantActionPlan` turns a validated agent response plus the current workspace snapshot into a typed action plan. It performs no mutation and is unit-tested independently.
- `executeAssistantActionPlan` is the only layer that applies a plan to workspace actions. This maintains the application—not the model—as the authority that changes drafts, collections, search state, or tabs.
- The persisted chat store exposes append, replacement, and removal operations for stable pending-message lifecycle management. Persisted history is a local transcript, not model context; each model request uses only the current user message and the active-request availability flag.

These boundaries make future structured-output or MCP adapters interchangeable without granting an AI provider direct access to workspace state or mutation APIs.

## Local Discovery

Discovery lives behind `src/services/platform` and is implemented by the focused `src-tauri/src/ai_agents/` Tauri feature module. `src-tauri/src/lib.rs` only registers those commands with the desktop application. The backend resolves every selected agent ID against its fixed allowlist; it does not trust a renderer-provided endpoint or protocol.

The frontend calls the desktop bridge commands `discover_ai_agents`, `discover_ai_agent_models`, `start_mcp_assistant_session`, `run_mcp_assistant_turn`, `submit_mcp_assistant_tool_results`, `stop_mcp_assistant_session`, and `revoke_mcp_assistant_scope`; their names are kept aligned with the corresponding Tauri command handlers.

The bridge discovers supported CLIs from `PATH` and standard GUI-safe install locations, plus localhost HTTP agents on fixed ports. The backend resolves every CLI and HTTP selection from a fixed allowlist; a renderer cannot supply a command, endpoint, or protocol. All agent calls have a 1 MB output limit and a 120-second timeout.

Supported CLI commands are `claude`, `agy`, `codex`, `gemini`, `opencode`, `cursor-agent`, `copilot`, and `kiro-cli`. Fetchx does not send stored request values to either kind of agent and never executes an assistant-created request automatically.

Supported HTTP probes include:

- `http://127.0.0.1:37373` for the Fetchx local agent protocol;
- `http://127.0.0.1:1234` for OpenAI-compatible local servers such as LM Studio;
- `http://127.0.0.1:11434` for Ollama chat.

## Agent Response Contract

Agents receive the user’s message and a boolean stating whether an active request exists; Fetchx does not include stored request names, URLs, headers, bodies, contract arguments, or environment values in the prompt. Agents must respond with JSON:

```json
{
  "message": "Short summary for the user.",
  "action": "create_request",
  "request": {
    "name": "GitHub User",
    "type": "GET",
    "target": "https://api.github.com/users/octocat"
  }
}
```

`action` may be `create_request`, `update_request`, `create_collection`, `create_collection_with_request`, `save_request_to_collection`, `search_requests`, `open_request`, `run_request`, or `none`. Search and request-opening actions include a `search` object such as `{"keyword":"GitHub users"}`. For backward compatibility, the parser also accepts the former `create` and `update` request actions. The parser only accepts fields that exist on `RequestItem`, normalizes allowed method values, and converts any cURL value returned as `request.target` into the corresponding REST request fields before applying changes.

The Fetchx local HTTP protocol accepts `POST /chat` with:

```json
{ "prompt": "..." }
```

It should return one of:

```json
{ "content": "{...structured agent response...}" }
```

```json
{ "message": "{...structured agent response...}" }
```

## MCP Security Architecture

The MCP-backed assistant enforces strict app-owned authority boundaries across the renderer, local store, and native Tauri runtime:

- **Workspace-Bound Scope & Epoch Authority (`contracts.ts`):** Every assistant session is bound to a single `workspaceId`, `taskId`, `sessionId`, and monotonically increasing `epoch`. Switching workspaces, clicking `Revoke`, clicking `Stop`, or disconnecting increments the epoch and immediately invalidates pending decisions and late-arriving tool results.
- **Model-Safe Context (`secrets.ts`):** `projectSafeContext` projects only opaque handles (`col_1`, `req_1`), safe aliases, request kinds, and boolean presence indicators. Raw request names, URLs, headers, bodies, contract arguments, and environment values are never sent to the model.
- **Composer Secret Preflight (`SecretPreflightBanner.tsx`):** `runComposerSecretPreflight` runs synchronously before message persistence or IPC send, blocking suspected private keys, Bearer/Basic tokens, provider API keys, and inline credential assignments without ever echoing the detected secret.
- **First-Party UI Cards (`assistant/`):** `ScopeGrantBanner`, `StepProgressCard`, `BlockedActionCard`, `DuplicatePickerCard`, `CredentialReviewDialog`, and `TaskSummaryCard` are rendered strictly from verified app state—never from model-generated HTML or markdown links.

## Qualified vs. Unqualified Runtimes

`LocalAgentConnectionDialog` displays explicit runtime qualification and processing destination metadata for every discovered agent:

- **Qualified (`Verified isolated`):** Meets platform isolation and MCP requirements on the current OS/version.
- **Unisolated CLI (Explicit Per-CLI Opt-In):** CLI agents (`cli:*`) remain `qualified: false` with `requiresOptIn: true`, labeled `Unisolated CLI` and `Runs on host machine (filesystem, shell, network)`. They cannot be connected or used for MCP assistant turns by default. Users can explicitly acknowledge an in-dialog warning explaining that the CLI runs directly on the host machine with filesystem, shell, and network access outside Fetchx's sandbox, which persists per-agent opt-in in `useAiAssistantStore` (`acknowledgedUnisolatedAgents`), enables **Connect**, passes `allowUnisolatedCli: true` to `start_mcp_assistant_session`, and displays `Unisolated CLI (opt-in)` in `ScopeGrantBanner`.
- **Unqualified (`Unavailable`):** Non-CLI runtimes that fail desktop isolation requirements cannot be selected for MCP assistant tasks. Existing saved agent preferences and legacy transcripts remain visible without deletion.
- **Processing Destination Labels:** Localhost endpoints are never labeled `Offline / Local-only` merely because their URL is `127.0.0.1` or `localhost`; they display `Localhost endpoint (isolation unverified — cannot confirm offline-only)` unless platform isolation is verified.

## Transport Matrix

| Transport | Scope | Authority & Limits |
| --- | --- | --- |
| **Desktop MCP Bridge (`src-tauri/src/ai_agents/`)** | Localhost services & qualified runtimes | Allowlisted agent IDs only; 1 MB output cap; 120s active processing cap (`ACTIVE_PROCESSING_CAP_MS`). |
| **Renderer Tool Envelope (`validateToolEnvelope`)** | Fixed 13-tool allowlist (`ALLOWED_MCP_TOOL_NAMES`) | Rejects unknown fields, payloads exceeding depth 6, arrays/keys > 100, or strings > 16,384 chars. |
| **Web Browser** | Discovery disabled | `LocalAgentConnectionDialog` prompts the user to open Fetchx Desktop. |

## CredentialBinding Ledger & Review

- **`CredentialReviewDialog`:** Triggered when an AI-edited or imported request changes destination (`origin`, `scheme`, `port`) or credential slot, or when sending a request with a missing/invalidated binding.
- **Diff & Safe Default:** Highlights scheme downgrades (`https` -> `http`) and origin changes, displays Web3 network/contract context when applicable, shows only masked variable references (e.g. `{{API_TOKEN}}`), and defaults initial focus to `Cancel (keep protected)`.
- **Uniform Policy Errors (`getUniformProtectedPolicyError`):** Protected environment/secret denials return a single fixed message (`PROTECTED_POLICY_DENIED`) regardless of variable existence or lock state to prevent membership-oracle probing.

## Turn & Workspace Budgets (`budgets.ts`)

| Budget Limit | Constant | Cap |
| --- | --- | --- |
| Per-turn tool attempts | `MAX_TURN_TOOL_ATTEMPTS` | 12 |
| Per-turn committed changes | `MAX_TURN_COMMITTED_CHANGES` | 10 |
| Per-turn UI transitions | `MAX_TURN_UI_TRANSITIONS` | 3 |
| Per-turn new objects | `MAX_TURN_NEW_OBJECTS` | 5 |
| Workspace rolling window (60s) attempts | `MAX_WORKSPACE_WINDOW_ATTEMPTS` | 30 |
| Workspace rolling window (60s) changes | `MAX_WORKSPACE_WINDOW_COMMITTED_CHANGES` | 20 |
| Workspace rolling window (60s) new objects | `MAX_WORKSPACE_WINDOW_NEW_OBJECTS` | 10 |

Safe `Undo` (`TaskSummaryCard` + `evaluateUndo` in `undo.ts`) remains available per session even when AI quota is exhausted, and performs conflict detection before reverting any user-modified requests or collections.

## User-Only Blocked-Action Shortcuts

When an action is denied by policy (`BlockedReasonClass`), `BlockedActionCard` renders:

- A `Not performed` badge, fixed app-owned safety reason, and manual guidance.
- Up to **2** allowlisted shortcut buttons (`UserShortcutDestination`: `environment-manager`, `rpc-manager`, `agent-manager`, `workspace-manager`, `request-review`, `response-view`, `logs-view`, `credential-review`).
- Click-time validation (`validateUserShortcutDispatch`) requiring a direct user gesture, matching `currentWorkspaceId`, and an existing `targetObjectId`. Stale shortcuts are disabled with an inline unavailability notice, and closing any opened manager restores focus without resuming inference.

## External MCP Bridge (Fetchx Desktop)

Fetchx Desktop can optionally expose a localhost-only MCP server (**External MCP Bridge**, disabled by default) so external AI tools such as Codex CLI, Claude Desktop, Cursor, or generic MCP clients can invoke Fetchx's allowlisted `P0_TOOLS` against the active workspace.

### Enabling & Security Controls

- **Off by Default:** The bridge does not bind a port or write `~/.fetchx/mcp-bridge.json` until explicitly enabled in **Connect a local agent → External MCP Bridge**. On web builds (`!isDesktop`), controls are disabled with an **Open Fetchx Desktop** notice.
- **Loopback & Bearer Auth:** Listens only on `127.0.0.1:<port>` (`POST /mcp`) with a 256-bit OS-CSPRNG Bearer token (`Authorization: Bearer <token>`), `Host` validation, `Origin` rejection against browser/DNS-rebinding requests, and a 256 KiB request body cap.
- **Token Rotation & Disable:** Rotating the token immediately invalidates prior tokens and increments the bridge epoch. Disabling the bridge or exiting Fetchx Desktop closes the listener, revokes the `external-mcp` workspace `ScopeGrant`, and removes `~/.fetchx/mcp-bridge.json`.
- **Workspace Scope & Undo:** `useExternalMcpBridge` listens to `mcp-external-tool-call` events, verifies `ScopeGrant` for `activeWorkspaceId`, runs `executeMcpToolBatch` (`P0_TOOLS` only, rolling budgets, `SafeContext`, `SideEffectContext`), submits results via `submit_external_mcp_tool_result`, and surfaces the latest activity in `RequestAssistantPanel` (`MCP :<port>` badge + `External MCP` card with `Open` and conflict-checked `Undo`). Environments, secrets, HTTP/RPC execution, wallet signing, and shell/filesystem tools remain blocked.

### Client Setup

#### Codex (`~/.codex/config.toml`)

```toml
[mcp_servers.fetchx]
url = "http://127.0.0.1:<port>/mcp"
bearer_token_env_var = "FETCHX_MCP_TOKEN"
# Or inline HTTP header if not using an env var:
# http_headers = { Authorization = "Bearer <token>" }
```

#### Generic MCP (HTTP / `stdio`)

- **HTTP endpoint:** `POST http://127.0.0.1:<port>/mcp` with header `Authorization: Bearer <token>`.
- **Generic `mcpServers` JSON (`mcp-remote` or `fetchx-mcp`):**

```json
{
  "mcpServers": {
    "fetchx": {
      "command": "npx",
      "args": [
        "-y",
        "mcp-remote",
        "http://127.0.0.1:<port>/mcp",
        "--header",
        "Authorization: Bearer <token>"
      ]
    }
  }
}
```


