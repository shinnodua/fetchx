use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::future::Future;
use std::pin::Pin;
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc, Mutex,
};
use std::task::{Context, Poll, Waker};

#[derive(Debug, Default)]
pub(crate) struct CancelSignal {
    cancelled: AtomicBool,
    wakers: Mutex<Vec<Waker>>,
}

impl CancelSignal {
    pub(crate) fn new() -> Arc<Self> {
        Arc::new(Self::default())
    }

    pub(crate) fn cancel(&self) {
        self.cancelled.store(true, Ordering::SeqCst);
        if let Ok(mut wakers) = self.wakers.lock() {
            for waker in wakers.drain(..) {
                waker.wake();
            }
        }
    }

    pub(crate) fn is_cancelled(&self) -> bool {
        self.cancelled.load(Ordering::SeqCst)
    }

    pub(crate) fn cancelled(&self) -> CancelFuture<'_> {
        CancelFuture { signal: self }
    }
}

pub(crate) struct CancelFuture<'a> {
    signal: &'a CancelSignal,
}

impl Future for CancelFuture<'_> {
    type Output = ();

    fn poll(self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<Self::Output> {
        if self.signal.is_cancelled() {
            return Poll::Ready(());
        }
        if let Ok(mut wakers) = self.signal.wakers.lock() {
            if self.signal.is_cancelled() {
                return Poll::Ready(());
            }
            wakers.push(cx.waker().clone());
        }
        Poll::Pending
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct LocalAiAgent {
    pub(super) id: String,
    pub(super) name: String,
    pub(super) kind: String,
    pub(super) command: Option<String>,
    pub(super) endpoint: Option<String>,
    pub(super) protocol: String,
    pub(super) qualified: bool,
    pub(super) requires_opt_in: bool,
    pub(super) isolation_label: String,
    pub(super) unavailable_reason: Option<String>,
}

#[derive(Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct LocalAiAgentModel {
    pub(super) id: String,
    pub(super) name: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct StartMcpSessionInput {
    pub(crate) agent_id: String,
    pub(crate) workspace_id: String,
    #[serde(default)]
    pub(crate) model: Option<String>,
    #[serde(default)]
    #[allow(dead_code)]
    pub(super) allow_unisolated_cli: Option<bool>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct McpSessionInfo {
    pub(crate) session_id: String,
    pub(crate) task_id: String,
    pub(crate) workspace_id: String,
    pub(crate) epoch: u64,
    pub(crate) agent_id: String,
    pub(crate) protocol: String,
    pub(crate) isolation_label: String,
    pub(crate) mcp_protocol_version: String,
    pub(crate) available_tools: Vec<String>,
    pub(crate) max_iterations: u32,
    pub(crate) max_input_chars: usize,
    pub(crate) max_output_tokens: u32,
    pub(crate) max_active_seconds: u64,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct RunMcpTurnInput {
    pub(crate) session_id: String,
    pub(crate) epoch: u64,
    pub(crate) prompt: String,
    #[serde(default)]
    pub(crate) safe_context: Option<Value>,
    #[serde(default)]
    pub(crate) model: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ValidatedMcpToolCall {
    pub(crate) call_id: String,
    pub(crate) operation_id: String,
    pub(crate) name: String,
    pub(crate) arguments: Value,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct McpToolExecutionResult {
    pub(crate) call_id: String,
    pub(crate) operation_id: String,
    #[serde(default)]
    pub(crate) is_error: bool,
    pub(crate) content: Value,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct SubmitMcpToolResultsInput {
    pub(crate) session_id: String,
    pub(crate) epoch: u64,
    pub(crate) results: Vec<McpToolExecutionResult>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct StopMcpSessionInput {
    pub(crate) session_id: String,
    #[serde(default)]
    pub(crate) epoch: Option<u64>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct RevokeMcpScopeInput {
    #[serde(default)]
    pub(crate) session_id: Option<String>,
    #[serde(default)]
    pub(crate) workspace_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(tag = "status", rename_all = "camelCase")]
pub(crate) enum McpTurnOutcome {
    #[serde(rename_all = "camelCase")]
    ToolCallsRequired {
        session_id: String,
        epoch: u64,
        iteration: u32,
        pending_tool_calls: Vec<ValidatedMcpToolCall>,
    },
    #[serde(rename_all = "camelCase")]
    Completed {
        session_id: String,
        epoch: u64,
        iteration: u32,
        content: String,
    },
    #[serde(rename_all = "camelCase")]
    Stopped {
        session_id: String,
        epoch: u64,
        reason: String,
    },
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct McpSessionTermination {
    pub(crate) session_id: String,
    pub(crate) epoch: u64,
    pub(crate) status: String,
    pub(crate) stopped_within_ms: u128,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ExternalMcpBridgeStatus {
    pub(crate) enabled: bool,
    pub(crate) port: Option<u16>,
    pub(crate) endpoint_url: Option<String>,
    pub(crate) token: Option<String>,
    pub(crate) mcp_bridge_config_path: Option<String>,
    pub(crate) fetchx_mcp_command_path: Option<String>,
    pub(crate) last_error: Option<String>,
    pub(crate) epoch: u64,
    pub(crate) protocol_version: String,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ExternalMcpToolCallEvent {
    pub(crate) request_id: String,
    pub(crate) operation_id: String,
    pub(crate) name: String,
    pub(crate) arguments: Value,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct SubmitExternalMcpToolResultInput {
    pub(crate) request_id: String,
    #[serde(default)]
    pub(crate) is_error: bool,
    pub(crate) content: Value,
}
