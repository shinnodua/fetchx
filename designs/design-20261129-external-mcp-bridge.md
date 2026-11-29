---
id: DESIGN-20261129-external-mcp-bridge
type: design
status: complete
created: 2026-11-29
updated: 2026-11-29
owner: fetchx
relatedArtifactIds: [DESIGN-20261126-ai-assistant-mcp-security]
---
# External MCP Bridge for Fetchx Desktop — UX Design & Handoff

- **Design ID:** `DESIGN-20261129-external-mcp-bridge`
- **Status:** `complete`
- **Owner:** `fetchx`
- **Related Design:** [DESIGN-20261126-ai-assistant-mcp-security](./design-20261126-ai-assistant-mcp-security.md)
- **Root Mapping:** [Workspace design](../../../designs/design-20261129-external-mcp-bridge.md)

---

## 1. Summary & Design Principles

Fetchx Desktop can act as a local MCP server (**External MCP Bridge**) so external desktop AI tools (such as Codex CLI, Claude Desktop, Cursor, or generic MCP clients) can invoke Fetchx's allowlisted workspace tools (`P0_TOOLS`) over localhost (`127.0.0.1:<port>`) with Bearer token authentication.

Core UX principles:
1. **Off by default, explicit local opt-in:** The bridge never listens until the user explicitly enables it in Fetchx Desktop.
2. **Zero-secret exposure:** The Bearer token is masked by default, auto-remasks on dialog close, and external clients are strictly confined to `P0_TOOLS` (drafts, collections, search, navigation). Environments, secrets, request execution, and wallet signing remain blocked.
3. **Full visibility & safe rollback:** When an external MCP client mutates the active workspace, `RequestAssistantPanel` surfaces the latest external tool activity with a safe, conflict-checked `Undo` action.
4. **Flamingo Design System compliance:** All interactive controls use `@/components` barrel exports (`Alert`, `Badge`, `Button`, `Card`, `CardHeader`, `CardTitle`, `CardContent`, `Dialog`, `Input`, `Switch`, `Tabs`, `TabsList`, `TabsTrigger`, `TabsContent`) and Flamingo `@theme` tokens (`primary-*`, `secondary-*`, `background`, `foreground`, `destructive`, `status-warning`, `status-error`). Zero raw HTML `<button>` or `<input>` elements and zero hardcoded colors.

---

## 2. Entry Points & Navigation

### 2.1 `LocalAgentConnectionDialog` Top-Level Tabs
Upgrade `LocalAgentConnectionDialog` (`max-w-xl`) to use Flamingo `Tabs` (`defaultValue="local-agents"`, or controlled `activeTab` prop so `RequestAssistantPanel` can open directly to `"external-mcp"`):

```text
+---------------------------------------------------------------+
| Connect a local agent                                    [X]  |
| Choose a detected local service, AI CLI, or external MCP.     |
+---------------------------------------------------------------+
| [ Local Agents ]  [ External MCP Bridge  (Active / Disabled) ]|
+---------------------------------------------------------------+
| <TabsContent>                                                 |
|   ...                                                         |
+---------------------------------------------------------------+
|                                                      [ Done ] |
+---------------------------------------------------------------+
```

- **Tab 1 (`local-agents`):** Existing `Available agents`, `Refresh`, agent list, and `Model` `Select` (unchanged behavior).
- **Tab 2 (`external-mcp`):** **External MCP Bridge** configuration, status, Bearer token management, copyable Codex / Generic MCP snippets, and security boundary notice.
- Tab trigger for `External MCP Bridge` may include a compact `Badge` dot/label (`Active` in `secondary` when enabled) so users can see bridge state at a glance.

### 2.2 `RequestAssistantPanel` Header / Strip Entry Point
In `RequestAssistantPanel`:
- In the **Agent & Scope Strip** (Zone 2, next to `Manage`), when the External MCP Bridge is enabled, display a compact clickable status `Button` (`variant="ghost"`, `size="sm"`, `h-7`) or `Badge` (`variant="secondary"`): `MCP :${port}` that opens `LocalAgentConnectionDialog` directly on the `external-mcp` tab.
- When disabled, no extra noise is added to the assistant header; users access it via `Manage` -> `External MCP Bridge`.

---

## 3. Detailed UI Specification: `External MCP Bridge` Tab

### 3.1 Bridge Control & Status Card
Rendered inside a Flamingo `Card` (`border-foreground/10`):

```text
+---------------------------------------------------------------+
| External MCP Bridge                 [Badge: Disabled]  [Switch]|
| Allow local MCP clients on this machine to edit drafts &      |
| collections in the active workspace.                          |
+---------------------------------------------------------------+
```

- **Toggle Control:** Flamingo `Switch` (`checked={isBridgeEnabled}`, `onCheckedChange={onToggleBridge}`, `disabled={!isDesktop || isTogglingBridge}`, `aria-label="Enable External MCP Bridge"`).
  - **Default state:** `false` (off by default).
- **Status `Badge`:**
  - **Disabled:** `<Badge variant="ghost">Disabled</Badge>`
  - **Starting / Restarting:** `<Badge variant="primary">Starting…</Badge>`
  - **Active:** `<Badge variant="secondary">Active on 127.0.0.1:{port}</Badge>` (with `CheckSolidIcon` `h-3.5 w-3.5 mr-1`)
  - **Error:** `<Badge variant="ghost" className="bg-destructive/15 text-destructive">Unavailable</Badge>`
- **Non-Desktop Guard (`!isDesktop`):**
  - Render `<Alert title="Open Fetchx Desktop">` explaining: *"External MCP Bridge listens on 127.0.0.1 and is only available in Fetchx Desktop."*
  - Disable `Switch`, token controls, and copy actions.
- **Startup / Port Bind Error (`bridgeError`):**
  - Render `<Alert variant="destructive" title="Bridge failed to start">{bridgeError}</Alert>`.

### 3.2 Bearer Token Management Row
Rendered inside a Flamingo `Card` (or section below the toggle card) when `isDesktop` is true; controls are disabled with muted styling when `isBridgeEnabled` is `false`:

- **Label:** `Bearer Token` (with helper text: `Required in the Authorization header for all external MCP requests.`)
- **Inline Action Row (Flamingo Rule 5 — matching `sm` density, `h-7`):**
  - `Input` (`density="sm"`, `readOnly`, `type={isTokenRevealed ? 'text' : 'password'}`, `className="font-mono text-xs flex-1"`, `aria-label="External MCP Bearer Token"`):
    - Masked preview when hidden (e.g., `••••••••••••1a2b` or password-masked value).
    - Full token when revealed.
  - `Button` (`type="button"`, `variant="ghost"`, `size="sm"`, `aria-pressed={isTokenRevealed}`): `Reveal` / `Hide`.
  - `Button` (`type="button"`, `variant="outline"`, `size="sm"`): `Copy` (copies active token; shows `Copied` for 2s and announces `"Bearer token copied"` via `aria-live="polite"`).
  - `Button` (`type="button"`, `variant="outline"`, `size="sm"`, `isLoading={isRotatingToken}`): `Rotate Token`.
- **Token Rotation Behavior:**
  - Clicking `Rotate Token` immediately generates a new token, invalidates the previous token on the local bridge server, and displays an inline `Alert` (`variant="warning"` or subtle status text): `"Token rotated. Update any connected external MCP clients with the new token."`
  - Auto-remasks token (`isTokenRevealed = false`) whenever `LocalAgentConnectionDialog` closes.

### 3.3 Copyable Client Configuration Snippets
Use nested Flamingo `Tabs` (`defaultValue="codex"`) inside a `Card` so users can switch cleanly between **Codex (`~/.codex/config.toml`)** and **Generic MCP**:

#### Tab A: `Codex (~/.codex/config.toml)`
- **Description:** `Add this block to ~/.codex/config.toml to connect Codex CLI to Fetchx Desktop.`
- **Snippet Preview (`<pre className="overflow-x-auto rounded-xl border border-foreground/10 bg-foreground/[0.03] p-3 font-mono text-xs leading-5 text-foreground">`):**
  ```toml
  [mcp_servers.fetchx]
  url = "http://127.0.0.1:<port>/mcp"
  bearer_token_env_var = "FETCHX_MCP_TOKEN"
  # Or inline HTTP header if not using an env var:
  # http_headers = { Authorization = "Bearer <masked-or-revealed-token>" }
  ```
  *(Note: Preview masks the token as `••••••••••••<last4>` unless `Reveal` is active. Clicking `Copy config.toml` copies the ready-to-use snippet with the active port and token, or env-var form as configured by the implementation, and shows `Copied!` for 2s.)*
- **Action Row:**
  - `Button` (`variant="primary"`, `size="sm"`, `disabled={!isBridgeEnabled}`): `Copy config.toml`
  - Helper text: `Binding: 127.0.0.1:<port> (localhost only)`

#### Tab B: `Generic MCP`
Supports both **Streamable HTTP / SSE** clients and **`stdio` bridge** clients:
1. **HTTP Endpoint URL row (`density="sm"` inline row):**
   - `Input` (`density="sm"`, `readOnly`, `value="http://127.0.0.1:<port>/mcp"`, `className="font-mono text-xs"`, `aria-label="MCP HTTP endpoint URL"`)
   - `Button` (`variant="outline"`, `size="sm"`, `disabled={!isBridgeEnabled}`): `Copy URL`
   - Helper note: `Send header Authorization: Bearer <token>`
2. **Generic `stdio` / `mcpServers` JSON snippet:**
   - Preview `<pre>` showing the `mcpServers.fetchx` JSON block (using the local `stdio` bridge command or HTTP URL + `Authorization` header):
     ```json
     {
       "mcpServers": {
         "fetchx": {
           "command": "npx",
           "args": ["-y", "mcp-remote", "http://127.0.0.1:<port>/mcp", "--header", "Authorization: Bearer <token>"]
         }
       }
     }
     ```
     *(If Fetchx Desktop ships a native stdio shim binary, substitute the app-provided stdio command/args.)*
   - `Button` (`variant="primary"`, `size="sm"`, `disabled={!isBridgeEnabled}`): `Copy MCP JSON`

### 3.4 Security Notice (`P0_TOOLS` vs Blocked Capabilities)
Always visible at the bottom of the `External MCP Bridge` tab using Flamingo `Alert` (`variant="default"`, `icon={<InfoIcon ... />}`):

- **Title:** `Scoped workspace permissions (P0_TOOLS only)`
- **Body (concise two-part list):**
  - **Allowed:** External MCP clients can invoke `P0_TOOLS` in the active workspace — create/update REST & Web3 request drafts, create collections, search local requests, and open allowed UI sections.
  - **Blocked:** Environments, secrets, sending HTTP/RPC requests, wallet signing, export, and filesystem/shell execution remain strictly blocked by Fetchx Desktop.

---

## 4. Last External Tool Activity & Undo Visibility in `RequestAssistantPanel`

When an external MCP client invokes a tool against the active workspace, `RequestAssistantPanel` provides immediate, non-intrusive visibility without requiring the user to have an active chat turn:

### 4.1 Placement & Structure
Rendered as a compact first-party `Card` (`border-primary-200/70 dark:border-primary-800/60 bg-background/85`) pinned at the top of Zone 3 (or directly below the Agent & Scope strip) whenever `lastExternalMcpActivity` is present for the current workspace:

```text
+-------------------------------------------------------+
| [Badge: External MCP]  2m ago               [Dismiss] |
| create_request_draft • "Create Order"                 |
| 1 workspace change                                    |
| [ Open Request ]  [ Undo external change ]            |
+-------------------------------------------------------+
```

### 4.2 States & Interactions
- **Read-only tool (e.g., `search_requests`, `navigate_to_section`):**
  - Displays `[Badge: External MCP]`, tool name + safe target summary, and relative timestamp (`Just now`, `2m ago`).
  - No `Undo` button shown (no workspace mutation occurred).
- **Mutating tool (e.g., `create_request_draft`, `update_request_draft`, `create_collection`):**
  - Displays mutation count (e.g., `1 workspace change`) and **Safe `Undo` `Button` (`variant="outline"`, `size="sm"`)**: `Undo external change`.
  - **Conflict detection:** Uses the exact same conflict-detection contract defined in `DESIGN-20261126-ai-assistant-mcp-security` §3.2.C (`UndoConflicts`). If the user manually edited the AI-created draft or added requests to an AI-created collection, clicking `Undo` shows an inline `Alert` (`Conflict detected`) and refuses destructive deletion.
  - **Optional `Open` shortcut (`Button variant="ghost" size="sm"`):** Navigates to the created/updated draft or collection if it still exists in the active workspace.
- **Workspace switch:** External activity banner is scoped to `workspaceId`; switching workspaces hides/clears stale activity from the previous workspace.
- **Security:** Tool summaries never display raw environment values, secret literals, or full resolved URLs with query tokens.

---

## 5. Accessibility & Responsive Behavior

1. **Keyboard & Screen Readers:**
   - `Tabs` (`Local Agents` / `External MCP Bridge`, and `Codex` / `Generic MCP`) support standard arrow-key tab navigation and `aria-selected`.
   - `Switch` uses native `<input type="checkbox">` semantics (`sr-only` peer) with explicit `aria-label` and visible focus ring.
   - `Copy` buttons trigger a polite `aria-live="polite"` status region announcing `"Copied to clipboard"` without stealing focus.
   - `Reveal` / `Hide` button exposes `aria-pressed={isTokenRevealed}` and `aria-label`.
2. **Narrow Viewports & Overflow:**
   - `LocalAgentConnectionDialog` (`max-w-xl`) constrains code `<pre>` blocks with `overflow-x-auto max-w-full` so long tokens or commands never cause horizontal dialog overflow.
   - `RequestAssistantPanel` (`360px`–`420px` width) wraps activity card action buttons with `flex-wrap gap-2` and `size="sm"` (`h-7` / `h-8`).
3. **Reduced Motion:**
   - Respect `useReducedMotion()` on any `Badge` / `Card` / `Alert` entrance transitions.

---

## 6. Assumptions & Open Questions

- **Assumptions:**
  - Fetchx Desktop's main process owns the localhost HTTP/MCP server lifecycle (`127.0.0.1:<port>`), ephemeral or configured port selection, and Bearer token generation/rotation, exposing IPC methods to the renderer.
  - External MCP tool calls execute against the currently active workspace in Fetchx Desktop and emit structured activity + undo entries to the assistant store.
- **Open Question:**
  - If Fetchx Desktop ships a dedicated `stdio` wrapper binary (instead of `mcp-remote`), replace the `npx mcp-remote` command in the Generic MCP JSON snippet with the exact bundled binary path/command.
