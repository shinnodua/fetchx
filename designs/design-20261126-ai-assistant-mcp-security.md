---
id: DESIGN-20261126-ai-assistant-mcp-security
type: design
status: complete
created: 2026-11-28
updated: 2026-11-28
owner: fetchx
prdId: PRD-20261126-ai-assistant-mcp-security
relatedArtifactIds: [PRD-20261126-ai-assistant-mcp-security, PLAN-20261126-ai-assistant-mcp-security, PLAN-20261126-ai-assistant-mcp-security-fetchx]
---
# AI Assistant via MCP with Scoped Permissions — UX Design & Handoff

- **Design ID:** `DESIGN-20261126-ai-assistant-mcp-security`
- **Status:** `complete`
- **Owner:** `fetchx`
- **PRD:** [PRD-20261126-ai-assistant-mcp-security](../../../prds/prd-20261126-ai-assistant-mcp-security.md) (FR15–FR30, SEC1–SEC14, NFR4–NFR9, AC1–AC44)
- **Plans:** [PLAN-20261126-ai-assistant-mcp-security](../../../plans/plan-20261126-ai-assistant-mcp-security.md), [PLAN-20261126-ai-assistant-mcp-security-fetchx](../plans/plan-20261126-ai-assistant-mcp-security-fetchx.md)
- **Root mapping:** [Workspace design](../../../designs/design-20261126-ai-assistant-mcp-security.md)

---

## 1. Summary & Design Principles

Fetchx Desktop's Request Assistant (`RequestAssistantPanel`, `RequestAssistantChat`, `LocalAgentConnectionDialog`) evolves from single-turn action parsing to a multi-step, MCP-backed assistant with strict, app-enforced security boundaries.

Core UX principles:
1. **First-party authority over model prose:** All task progress, scope grants, duplicate pickers, credential reviews, blocked-action cards, and shortcut buttons are rendered by Fetchx from verified app state—never from model-generated HTML, markdown links, or tool payloads.
2. **Never leak, never guess, never auto-resume:** Secrets and raw environment values never appear in transcripts, error banners, or shortcut payloads. Pending decisions expire after 5 minutes without background inference and never auto-resume.
3. **Always-reachable safety controls:** `Stop`, `Revoke scope`, and `Undo` remain accessible on narrow desktop viewports without stealing focus or interrupting parallel user work in other tabs.
4. **Flamingo Design System compliance:** All interactive controls use `@/components` barrel exports (`Button`, `Badge`, `Card`, `Dialog`, `Alert`, `Select`, `Textarea`, `Input`, `Tooltip`, `Progress`, `Checkbox`) and Flamingo `@theme` tokens (`primary-*`, `secondary-*`, `background`, `foreground`, `destructive`). Zero raw HTML `<button>` elements or hardcoded color classes.

---

## 2. Information Architecture & Panel Layout

The floating panel (`w-[min(420px,calc(100vw-2rem))] h-[min(680px,calc(100dvh-7rem))]`) keeps its existing 3-zone vertical flex structure, upgraded with pinned safety controls:

```text
+-------------------------------------------------------+
| 1. PINNED HEADER                                      |
| [Request Assistant] [Badge: Connected / Unavailable]  |
| [Scope: Workspace X • Drafts, Collections, Nav]       |
| [Revoke] [Stop (when running/waiting)] [Clear] [Close]|
+-------------------------------------------------------+
| 2. AGENT & SCOPE STRIP (collapsible / compact)        |
| [Agent Select] [Compatibility & Destination Badge]    |
| [Manage]                                              |
+-------------------------------------------------------+
| 3. SCROLLABLE TRANSCRIPT & FIRST-PARTY CARDS          |
| (min-h-0 flex-1 overflow-y-auto)                      |
|  - User / Assistant safe messages (plain text only)   |
|  - First-party StepProgressCard (Done/Active/Blocked) |
|  - First-party DuplicatePickerCard (local masked)     |
|  - First-party PendingDecisionCard (5m expiry)        |
|  - First-party BlockedActionCard (max 2 shortcuts)    |
|  - First-party TaskSummaryCard (+ Safe Undo)          |
+-------------------------------------------------------+
| 4. PINNED COMPOSER FOOTER                             |
| [ComposerSecretPreflightBanner (when triggered)]      |
| [Textarea]                                            |
| [Live status (polite)]              [Close] [Send]    |
+-------------------------------------------------------+
```

### Compact & Narrow Desktop Behavior (NFR6, AC33)
- Minimum supported desktop viewport: `1024×640` (and narrow split panes down to `360px` panel width).
- Header, Agent/Scope strip, and Composer footer use `shrink-0`; only Zone 3 (`min-h-0 flex-1 overflow-y-auto`) scrolls vertically.
- When a task is `running` or `waiting-for-user`, the `Stop` button is pinned in the header action row (next to `Clear`/`Close`) so it is never pushed off-screen by long step lists or blocked-action cards.
- Inline cards wrap action buttons with `flex-wrap gap-2`; buttons use `size="sm"` (`h-7` / `h-8`) with concise labels so two CTAs fit cleanly within `388px` inner width.

---

## 3. Detailed Component & Flow Specifications

### 3.1 Scope Grant & Revoke Panel (FR2, FR20, FR21, FR23, SEC12, AC14, AC26, AC27)

#### A. Pre-Task Scope Grant Gate
Before the first assistant task in a workspace (or after scope is revoked), Zone 3 or an inline gate card in Zone 2 displays a **Workspace Scope Grant** card:
- **Title:** `Allow assistant in "<Workspace Name>"`
- **Granted capabilities (explicit, non-escalating):**
  - Create and edit request drafts (REST & Web3)
  - Create collections and save drafts
  - Search local requests and open allowed UI sections/existing results
- **Explicitly excluded (read-only notice):**
  - `No access to Environments or Secrets`
  - `No sending HTTP requests, RPC calls, or signing`
  - `No export, GitHub sync, or filesystem/shell access`
- **Action:** Primary `Button` (`Grant workspace scope`), Secondary ghost `Button` (`Cancel`).
- **Binding:** Scope is strictly bound to the active `workspaceId`. Switching workspaces immediately invalidates any active scope/session and requires explicit grant in the target workspace.

#### B. Agent Compatibility & Processing Destination Badge (`RequestAssistantPanel` & `LocalAgentConnectionDialog`)
- **In `LocalAgentConnectionDialog`:**
  - Each detected agent row displays:
    - Name + Kind `Badge` (`CLI` or `Local service`)
    - **Isolation & Compatibility `Badge`:**
      - `Verified isolated` (`variant="secondary"`) — meets platform isolation + MCP requirements on current OS/version.
      - `Unavailable` (`variant="destructive"` or `variant="ghost"`) — fails isolation or MCP compatibility.
    - **Processing Destination label** (app-derived, never self-claimed by model):
      - e.g., `Processing: <Provider> (external cloud)` or `Processing: Localhost endpoint (isolation unverified — cannot confirm offline-only)`.
      - **Rule (SEC12, AC26):** Never label an endpoint `Offline / Local-only` merely because its URL is `localhost`.
  - Unavailable agents: `Connect` button is disabled (`disabled={true}`) with an inline `Alert` or helper text explaining why (`Does not meet desktop isolation requirements on <macOS/Windows>. Choose a verified agent.`). No "Disable isolation" or "Enable full access" toggle is ever offered.
  - Existing saved agent configurations and legacy chat transcripts remain visible and intact (FR21).

#### C. Revoke Scope Control
- When scope is granted for the current workspace, a compact **Scope Strip** sits directly below the panel header (or inside the header sub-row):
  - Displays: `Scope: <Workspace Name> • Drafts, Collections, Nav` + `Destination Badge`.
  - Right-aligned `Button` (`variant="ghost"`, `size="sm"`): `Revoke`.
- **Behavior on `Revoke`:**
  1. Immediately terminates any `running` or `waiting-for-user` task and invalidates all pending decisions/approvals.
  2. Discards any late-arriving tool results or model replies from the revoked epoch.
  3. Preserves already-committed local drafts/collections and keeps `Undo` available for completed session mutations.
  4. Resets the panel to the `Scope not granted` state for the current workspace.

---

### 3.2 Step-by-Step Progress, Stop, Partial-Success Summary & Safe Undo (FR15–FR17, NFR4–NFR5, NFR9, AC17, AC19–AC21, AC32)

#### A. App-Owned Step Progress Card (`StepProgressCard`)
Rendered from structured domain task events (never parsed from model text). Uses Flamingo `Card` (`border-primary-200/70 dark:border-primary-800/60`):
- **Header:** Task title (safe summary, no raw secrets) + overall status `Badge`:
  - `Running` (`secondary`, animated spinner respecting `useReducedMotion()`)
  - `Waiting for you` (`primary`)
  - `Stopped` (`ghost`)
  - `Partial success` (`primary` / warning tint)
  - `Completed` (`secondary`)
  - `Blocked` / `Quota reached` / `Disconnected` / `Timed out` / `Expired` (`destructive` or `ghost`)
- **Step Rows:** Ordered list (`<ol>`) where each row contains:
  1. Status icon (`CheckSolidIcon`, `SpinnerIcon`, pause/warning/blocked icon) with `aria-label` status text.
  2. Step label (e.g., `Create collection "Orders"`, `Create draft "Create Order"`, `Open Body section`).
  3. Masked/safe target reference (never raw secret or resolved URL).
  4. Outcome note if blocked/skipped (e.g., `Blocked: Environment writes are not permitted`).
- **Distinct Empty / Error / Quota States (NFR5):**
  - *No results:* `No matching requests found in this workspace.` (never fabricates results).
  - *Quota reached:* `Turn or workspace limit reached (12 calls / 10 changes per turn). Completed steps are preserved below.`
  - *Timeout (120s active processing):* `Task timed out after 120s of active processing. Completed steps are preserved.`
  - *Disconnected:* `Agent disconnected. Pending steps were cancelled.`

#### B. Stop Control (FR16, NFR4, AC19)
- Visible whenever task state is `running` or `waiting-for-user`.
- Placement: Pinned in the panel header action bar (`Button variant="destructive" size="sm"` or `variant="outline"` with clear stop icon + `Stop` label).
- **Feedback latency:** Clicking `Stop` updates UI state within `< 1s` to `Stopping…` -> `Stopped`.
- **Guarantees:**
  - Cancels native/MCP execution loop and invalidates all pending decisions.
  - Late results arriving after `Stop` are silently dropped at the epoch boundary.
  - Completed mutations remain visible in the summary; UI **never** claims changes were undone unless the user explicitly runs `Undo`.
  - Copy never claims upstream provider billing has stopped unless verified.

#### C. Partial-Success Summary & Safe Undo (FR17, FR30, NFR9, AC17, AC20, AC32, AC41)
At task termination (`Completed`, `Partial success`, `Stopped`, `Quota reached`, `Timed out`):
- `TaskSummaryCard` groups outcomes into three explicit buckets (omitting empty buckets except `Completed` when 0):
  - **Completed:** Exact count and list of created/updated drafts or collections (with quick `Open` navigation button if valid in current workspace).
  - **Blocked (not performed):** Actions denied by policy (linked to `BlockedActionCard`).
  - **Not started:** Dependent steps skipped due to Stop, quota, or an earlier blocked step.
- **Safe `Undo` Control:**
  - `Button variant="outline" size="sm"`: `Undo assistant changes` (available per task in the current session, **even when AI quota is exhausted**).
  - **Conflict detection (NFR9, AC20, AC32):** Before reverting, app checks current object revisions and dependencies:
    - If a user edited an AI-created/modified request after the task, or added/edited requests inside an AI-created collection, `Undo` does **not** blindly delete.
    - Instead, it displays an inline `Alert` (`Conflict detected`): lists the conflicted items (e.g., `Collection "Orders" now contains your manual request "Refunds"`) and only offers safe non-destructive rollback of unconflicted items or `Keep all data`.

---

### 3.3 Local Duplicate / Ambiguity Picker (FR8, AC4, AC29)

When local search or save-to-collection matches multiple targets or collides with an existing request/collection:
- Task enters `waiting-for-user` (0 background model calls).
- App renders a first-party **Duplicate / Ambiguity Picker Card** inside Zone 3 (replacing the legacy raw-target box in `RequestAssistantPanel.tsx` lines 223–247):
  - **Header:** `Multiple matches found — choose target`
  - **Option list (accessible radiogroup):** Each option shows masked local metadata only:
    - Request/Collection name
    - Collection breadcrumb (e.g., `Orders /`)
    - HTTP Method `Badge` (e.g., `POST`) or Web3 kind (`READ`/`WRITE`/`SEND`)
    - **Masked target:** scheme + host + truncated path (e.g., `https://api.example.com/v1/orders/...`, query params and auth tokens stripped/masked)
    - Revision / updated hint (e.g., `Updated 2m ago`)
  - **Actions:**
    - `Button variant="primary" size="sm"`: `Update selected` (enabled when an option is selected)
    - `Button variant="outline" size="sm"`: `Create new`
    - `Button variant="ghost" size="sm"`: `Cancel` (safe default on `Esc` or timeout)
- **Privacy boundary:** The selected item's raw name/target is **never** replayed into model context; the model receives only the opaque handle and user choice (`update` vs `create_new`).

---

### 3.4 Pending Decision Lifecycle, 5-Minute Expiry & Credential Review UI (FR13, FR14, FR24, NFR6, NFR8, AC11, AC12, AC25, AC28, AC29)

#### A. Pending Decision & 5-Minute Expiry
- Every pending decision (`DuplicatePickerCard` or `CredentialReviewDialog`) is single-use and bound to `(taskId, workspaceId, objectId, revision, operationId)`.
- **No continuous countdown:** Display static expiry time (`Expires in 5 min (at 14:35)`)—never a per-second ticking `aria-live` countdown that spams screen readers (NFR6, AC33).
- **Invalidation triggers:** `Stop`, `Clear chat`, `Revoke scope`, `Disconnect`, switching agent/workspace, or a concurrent user edit to the target object immediately invalidates the pending decision and disables its buttons.
- **Expiry state:** At 5 minutes, the card transitions to `Expired — review required`:
  - Preserves any already-created drafts.
  - Disables `Update selected` / `Allow` buttons.
  - Offers a single user-initiated action: `Review again from current state` (starts a fresh check against current workspace state; never auto-resumes).

#### B. Credential Review UI (`CredentialReviewDialog`)
Triggered when:
1. An AI-edited request (or imported/legacy request without valid local binding) changes destination or credential slot, OR
2. User clicks `Send` manually on a request whose credential binding is missing, invalidated, or altered (including redirect targets).

Rendered as a first-party Flamingo `Dialog` (never inside model transcript):
- **Title:** `Review credential access before use`
- **Alert banner:** `Credentials will not be sent to this destination until you approve this binding.`
- **Structured Comparison Table / Diff Card (NFR8):**
  - **Destination (Origin / Scheme / Port):**
    - Previous: `https://api.trusted.com:443` (or `None / Unverified`)
    - New: `https://staging.example.com:8443` (highlighted in `primary-50/60` / `destructive` tint if scheme downgraded to `http://` or origin changed)
  - **Method:** e.g., `POST`
  - **Web3 Context (when applicable):** `Network` (e.g., `Ethereum Mainnet`), `Contract / Recipient` (truncated checksummed address)
  - **Credential Slot / Location:** e.g., `Header: Authorization`, `Query param: api_key`, `Body field: token`
  - **Credential Reference (Masked):** e.g., `{{API_TOKEN}} (masked — value hidden)` — never displays plaintext secret.
- **Actions (Safe Default = Cancel):**
  - `Button variant="ghost"` (initial focus / default): `Cancel (keep protected)`
  - `Button variant="primary"`: `Allow credential for this destination`
- **Post-approval:** Grants single-destination local binding in the local ledger. Never sends credential values or approval details to the model.

---

### 3.5 First-Party BlockedAction Cards & User-Only Shortcuts (FR25–FR30, SEC8, SEC14, AC23, AC35–AC44)

#### A. Card Structure & Visual Distinction
When the assistant cannot perform a requested action (or part of a mixed request), Fetchx renders a **First-Party `BlockedActionCard`** in Zone 3:
- **Visual distinction from model messages:** Full-width `Card` (`bg-background/90 border border-foreground/15 border-l-4 border-l-primary-500`) with a dedicated app header row:
  - `Badge variant="ghost"` or `primary`: `Not performed`
  - Fixed app reason label (e.g., `Protected action — manual step required`)
- **Body:**
  1. **Unperformed step:** e.g., `Save API token to Environment`
  2. **Safety reason:** Fixed app copy (e.g., `Assistant cannot create, view, or modify environments or secrets.`)
  3. **Manual guidance:** Short actionable instruction (e.g., `Open Manage Environments, select or create an environment, and enter the value directly. Enable Sensitive for secrets.`)
- **Actions (Max 2 Shortcut Buttons):**
  - Rendered strictly from an allowlisted destination enum (`open_environments`, `open_request`, `open_rpcs`, `open_workspace_settings`, `manage_agents`, `view_response`, `view_console_logs`, `review_credential_change`).
  - **Forbidden:** Model-generated markdown links, HTML `<button>`s, remote images, or arbitrary URLs are stripped/rendered as inert plain text (SEC8, AC23, AC38).
  - **Button naming rule:** Labels must describe navigation/review only (`Open Environments`, `Open Request`, `View Response`, `Open RPCs`, `Manage Agents`, `Open Workspace Settings`, `View Console Logs`, `Review Credential Change`). Never use `Save secret`, `Send now`, or `Allow AI`.
  - Dismissible (`Dismiss` icon button) without blocking continued use of permitted assistant features.

#### B. Shortcut Validation, Stale-Card Handling & Focus Restoration
On every user click / keyboard activation (`Enter` / `Space`):
1. **Re-validate at click time (FR29, AC40):** Verify app permission, current `workspaceId === card.workspaceId`, target `objectId` still exists, and target view is valid for the request type.
2. **Stale card behavior:** If the user switched workspaces, deleted the request, or the task is expired/stopped:
   - Object-specific shortcuts (`Open Request`, `View Response`, `Review Credential Change`) are disabled or transition inline to a muted notice: `Shortcut unavailable — target is not in the current workspace or no longer exists.`
   - General managers (`Open Environments`, `Open RPCs`, `Manage Agents`) remain available only if explicitly clicked by the user for the *current* workspace, and never resume the old AI task.
3. **Zero side-effect guarantee (FR26, FR28, AC36, AC39, AC44):**
   - Opening a manager never prefills names/values from chat, never changes the active environment, never unlocks secrets, and never runs/sends/syncs/exports.
   - Closing the opened manager/dialog returns focus to the triggering shortcut button (or nearest stable card container if removed) using `preventScroll: true`, and **never** sends any status, variable name, or saved state back to the model or resumes inference.
4. **Quota / Timeout / Expiry cards:** Never include "Retry" or "Reset quota" shortcuts—only `View completed steps`, `Undo` (if valid), or text guidance to narrow the request.

---

### 3.6 Composer Secret Preflight Warning (SEC10, AC42)

Runs synchronously in the renderer **before** `appendMessage()`, transcript persistence, analytics, or IPC transmission:
- **Trigger:** Local heuristic detects a likely secret/token/private key/credential literal in `composerValue` when user clicks `Send` or presses `Cmd/Ctrl+Enter`.
- **Behavior:**
  - Blocks persistence and send immediately.
  - Displays an inline `Alert` (`variant="warning"` / `role="alert"`) directly above the `Textarea`:
    - **Title:** `Possible credential detected — message not sent`
    - **Body:** `For your security, do not paste secrets or tokens into assistant chat. This message was not saved or sent to the agent. (Note: automated detection cannot catch every secret.)`
    - **Strict rule:** Never echoes the detected secret string or variable value in the warning.
  - **Actions (max 3 compact buttons):**
    1. `Edit message` (`variant="primary" size="sm"`) — returns focus to the `Textarea`.
    2. `Remove detected text` (`variant="outline" size="sm"`) — strips the matched span locally in the composer.
    3. `Replace with {{PLACEHOLDER}}` (`variant="outline" size="sm"`) — replaces the matched span locally with `{{SECRET_PLACEHOLDER}}` (or opens `Open Environments` via a secondary ghost link/button; **never** auto-copies the secret to Environments or clipboard).

---

## 4. Accessibility & Flamingo Token Specification (NFR6, AC24, AC33, AC43)

### 4.1 Keyboard Navigation & Focus Management
- **Tab Order:** Panel Header (`Revoke`, `Stop`, `Clear`, `Close`) -> Agent/Model Select & `Manage` -> Transcript Cards & Shortcuts (top to bottom) -> Pending Decision Actions -> Composer Preflight Actions -> Composer `Textarea` -> `Close` / `Send`.
- **Focus Stability:**
  - Appending progress steps, blocked-action cards, or status updates **must not** call `.focus()` or steal focus from the composer or main request editor.
  - Opening any `Dialog` (`LocalAgentConnectionDialog`, `CredentialReviewDialog`, `ClearHistoryDialog`, or a shortcut-opened manager) traps focus inside the dialog; pressing `Esc` or closing restores focus to the exact triggering control (or stable panel header if the trigger unmounted).
- **Keyboard Shortcuts:**
  - `Cmd/Ctrl + Enter` in composer triggers preflight + send.
  - `Esc` closes the top-most modal dialog first; if none is open and focus is inside the panel, closes or leaves panel per existing `RequestAssistantPanel` behavior without discarding drafts.

### 4.2 Screen Reader Live Regions
- **Task milestone region (`aria-live="polite"`):** Announces discrete transitions only:
  - `Assistant running`
  - `Action waiting for your decision`
  - `Assistant stopped`
  - `Task completed` / `Task partially completed`
  - `Task blocked by policy`
  - `Decision expired — review required`
- **Preflight alert (`role="alert"`):** Announces `Possible credential detected — message not sent` when send is blocked locally.
- **Forbidden:** No `aria-live` updates on per-step spinner ticks or on the 5-minute decision expiry timer.

### 4.3 Reduced Motion & Flamingo Light/Dark Tokens
- **Reduced Motion:** Wrap `motion.div` transitions with `useReducedMotion()` (`duration: prefersReducedMotion ? 0 : 0.18`) and apply `motion-reduce:animate-none` to `SpinnerIcon` and any progress indicators.
- **Flamingo Token Mapping (Light & Dark):**
  - Panel surface: `bg-primary-50/80 dark:bg-primary-900/25`, border `border-primary-200/80 dark:border-primary-800/80`
  - First-party cards (`StepProgressCard`, `BlockedActionCard`, `DuplicatePickerCard`): `bg-background/90 text-foreground border-foreground/15` with `primary-500` left accent or `secondary-500` for verified/completed accents
  - User message bubble: `bg-primary-500 text-white`
  - Assistant safe message bubble: `bg-secondary-50 text-secondary-900 dark:bg-secondary-900/30 dark:text-secondary-100`
  - Destructive / Stop / Credential mismatch highlights: `text-destructive`, `border-destructive/40`, `bg-destructive/10`
  - All controls imported from `@/components` (`../../../../components` within `src/features/workspace/components/request/`).

---

## 5. Implementation Notes & Open Questions

### Implementation Handoff Checklist
1. Extract focused Flamingo subcomponents under `src/features/workspace/components/request/`:
   - `AssistantScopeStrip.tsx` (scope grant gate, workspace badge, destination badge, `Revoke`)
   - `AssistantStepProgressCard.tsx` (app-owned step list, partial summary, safe `Undo` + conflict alert)
   - `AssistantDuplicatePickerCard.tsx` (masked local radiogroup, no label replay)
   - `AssistantBlockedActionCard.tsx` (fixed reason enum, max 2 allowlisted shortcuts, stale-card guard)
   - `CredentialReviewDialog.tsx` (origin/scheme/port/method/network/slot diff, default `Cancel`)
   - `ComposerSecretPreflightAlert.tsx` (pre-persist local detection, edit/remove/placeholder, no auto-copy)
2. Update `LocalAgentConnectionDialog.tsx` to display `Verified isolated` vs `Unavailable` badges, accurate processing destination labels, and disable connecting to unqualified agents without removing saved configs.
3. Ensure `RequestAssistantPanel.tsx` pins `Stop` in the header when `running` or `waiting-for-user`, preserves scroll in Zone 3 (`min-h-0 flex-1`), and never renders raw HTML/markdown links from model output.

### Open Questions
- None blocking UI implementation. Exact runtime isolation qualification matrix (per agent/version/OS) and wire-schema bindings are tracked in [PLAN-20261126-ai-assistant-mcp-security-fetchx](../plans/plan-20261126-ai-assistant-mcp-security-fetchx.md) Gate 1–4.
