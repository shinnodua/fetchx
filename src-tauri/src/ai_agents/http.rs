use super::models::parse;
use super::types::{CancelSignal, LocalAiAgent, LocalAiAgentModel};
use serde_json::{json, Value};
use std::{
    future::Future,
    io::{Read, Write},
    net::{SocketAddr, TcpStream},
    pin::Pin,
    task::{Context, Poll},
    time::Duration,
};

pub(super) const MAX_RESPONSE_BYTES: u64 = 1_048_576;
pub(super) const CONNECT_TIMEOUT: Duration = Duration::from_secs(3);
pub(super) const DEFAULT_READ_TIMEOUT: Duration = Duration::from_secs(45);
pub(super) const MAX_OUTPUT_TOKENS: u32 = 2_048;

pub(super) const HTTP_INFERENCE_ISOLATION_LABEL: &str =
    "Local HTTP inference — model process runs externally; Fetchx enforces tool/data isolation at the app boundary";
pub(super) const FETCHX_AGENT_ISOLATION_LABEL: &str =
    "Unqualified local HTTP endpoint — structured inference-only MCP turns not yet supported";
pub(super) const FETCHX_AGENT_UNAVAILABLE_REASON: &str =
    "Fetchx Local Agent does not yet support structured inference-only MCP tool turns.";

#[derive(Debug)]
pub(super) struct AgentEndpoint {
    pub(super) id: &'static str,
    pub(super) name: &'static str,
    pub(super) endpoint: &'static str,
    pub(super) protocol: &'static str,
    pub(super) qualified: bool,
}

const ENDPOINTS: &[AgentEndpoint] = &[
    AgentEndpoint {
        id: "fetchx-local-agent",
        name: "Fetchx Local Agent",
        endpoint: "http://127.0.0.1:37373",
        protocol: "fetchx-agent",
        qualified: false,
    },
    AgentEndpoint {
        id: "lm-studio",
        name: "LM Studio",
        endpoint: "http://127.0.0.1:1234",
        protocol: "openai-chat",
        qualified: true,
    },
    AgentEndpoint {
        id: "ollama",
        name: "Ollama",
        endpoint: "http://127.0.0.1:11434",
        protocol: "ollama-chat",
        qualified: true,
    },
];

pub(super) fn discover() -> Vec<LocalAiAgent> {
    ENDPOINTS
        .iter()
        .filter(|agent| port_is_open(agent.endpoint))
        .map(|agent| LocalAiAgent {
            id: format!("http:{}", agent.id),
            name: agent.name.to_string(),
            kind: "http".to_string(),
            command: None,
            endpoint: Some(agent.endpoint.to_string()),
            protocol: agent.protocol.to_string(),
            qualified: agent.qualified,
            requires_opt_in: false,
            isolation_label: if agent.qualified {
                HTTP_INFERENCE_ISOLATION_LABEL.to_string()
            } else {
                FETCHX_AGENT_ISOLATION_LABEL.to_string()
            },
            unavailable_reason: if agent.qualified {
                None
            } else {
                Some(FETCHX_AGENT_UNAVAILABLE_REASON.to_string())
            },
        })
        .collect()
}

pub(super) fn discover_models(agent_id: &str) -> Result<Vec<LocalAiAgentModel>, String> {
    let agent = agent_by_id(agent_id)?;
    let path = match agent.protocol {
        "ollama-chat" => "/api/tags",
        "openai-chat" => "/v1/models",
        _ => return Ok(Vec::new()),
    };
    request(agent.endpoint, "GET", path, None).map(|response| parse(&response))
}

pub(super) fn agent_by_id(agent_id: &str) -> Result<&'static AgentEndpoint, String> {
    let endpoint_id = agent_id
        .strip_prefix("http:")
        .ok_or_else(|| "Unsupported local agent.".to_string())?;
    ENDPOINTS
        .iter()
        .find(|agent| agent.id == endpoint_id)
        .ok_or_else(|| "Unsupported local agent.".to_string())
}

pub(super) fn parse_endpoint(endpoint: &str) -> Result<(&str, u16), String> {
    let trimmed = endpoint.trim();
    let without_scheme = trimmed
        .strip_prefix("http://")
        .ok_or_else(|| "Only http:// localhost agent endpoints are supported.".to_string())?;
    if without_scheme.contains('@')
        || without_scheme.contains('?')
        || without_scheme.contains('#')
    {
        return Err("Invalid agent endpoint.".to_string());
    }
    let host_port = without_scheme
        .split('/')
        .next()
        .ok_or_else(|| "Invalid agent endpoint.".to_string())?;
    let (host, port) = host_port
        .rsplit_once(':')
        .ok_or_else(|| "Agent endpoint must include a port.".to_string())?;
    if host != "127.0.0.1" && host != "localhost" {
        return Err("Only localhost agent endpoints are supported.".to_string());
    }
    let port = port
        .parse::<u16>()
        .map_err(|_| "Agent endpoint port is invalid.".to_string())?;
    if port == 0 {
        return Err("Agent endpoint port is invalid.".to_string());
    }
    Ok((host, port))
}

#[derive(Debug, Clone, PartialEq)]
pub(super) struct RawModelToolCall {
    pub(super) call_id: String,
    pub(super) name: String,
    pub(super) arguments: Value,
}

#[derive(Debug, Clone, PartialEq)]
pub(super) enum InferenceModelTurn {
    ToolCalls(Vec<RawModelToolCall>),
    Text(String),
    MalformedJson(String),
}

pub(super) fn build_inference_http_client(
    read_timeout: Duration,
) -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .no_proxy()
        .connect_timeout(CONNECT_TIMEOUT)
        .timeout(read_timeout)
        .build()
        .map_err(|error| format!("Failed to initialize inference HTTP client: {error}"))
}

struct RaceCancel<'a, F> {
    future: Pin<&'a mut F>,
    cancel: &'a CancelSignal,
}

impl<F: Future> Future for RaceCancel<'_, F> {
    type Output = Result<F::Output, ()>;

    fn poll(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<Self::Output> {
        if self.cancel.is_cancelled() {
            return Poll::Ready(Err(()));
        }
        let mut cancel_fut = self.cancel.cancelled();
        if Pin::new(&mut cancel_fut).poll(cx).is_ready() {
            return Poll::Ready(Err(()));
        }
        match self.future.as_mut().poll(cx) {
            Poll::Ready(output) => Poll::Ready(Ok(output)),
            Poll::Pending => Poll::Pending,
        }
    }
}

fn port_is_open(endpoint: &str) -> bool {
    let Ok((host, port)) = parse_endpoint(endpoint) else {
        return false;
    };
    let Ok(address) = format!("{host}:{port}").parse::<SocketAddr>() else {
        return false;
    };
    TcpStream::connect_timeout(&address, Duration::from_millis(180)).is_ok()
}

fn request(
    endpoint: &str,
    method: &str,
    path: &str,
    body: Option<String>,
) -> Result<String, String> {
    let (host, port) = parse_endpoint(endpoint)?;
    let mut stream =
        TcpStream::connect(format!("{host}:{port}")).map_err(|error| error.to_string())?;
    stream
        .set_read_timeout(Some(Duration::from_secs(120)))
        .map_err(|error| error.to_string())?;
    stream
        .set_write_timeout(Some(Duration::from_secs(10)))
        .map_err(|error| error.to_string())?;
    let body = body.unwrap_or_default();
    let request = format!("{method} {path} HTTP/1.1\r\nHost: {host}:{port}\r\nContent-Type: application/json\r\nAccept: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len());
    stream
        .write_all(request.as_bytes())
        .map_err(|error| error.to_string())?;
    let mut response = String::new();
    stream
        .take(MAX_RESPONSE_BYTES + 1)
        .read_to_string(&mut response)
        .map_err(|error| error.to_string())?;
    if response.len() as u64 > MAX_RESPONSE_BYTES {
        return Err("Agent response exceeded the 1 MB safety limit.".to_string());
    }
    let (head, body) = response
        .split_once("\r\n\r\n")
        .ok_or_else(|| "Agent returned an invalid HTTP response.".to_string())?;
    if !head.starts_with("HTTP/1.1 2") && !head.starts_with("HTTP/1.0 2") {
        return Err(format!(
            "Agent returned {}.",
            head.lines().next().unwrap_or("an HTTP error")
        ));
    }
    Ok(body.to_string())
}

pub(super) async fn send_inference_turn(
    endpoint: &str,
    protocol: &str,
    model: Option<&str>,
    messages: &[Value],
    tools: &[Value],
    read_timeout: Duration,
    cancel: &CancelSignal,
) -> Result<InferenceModelTurn, String> {
    if cancel.is_cancelled() {
        return Err("Session was cancelled.".to_string());
    }
    let (host, port) = parse_endpoint(endpoint)?;
    let base_url = format!("http://{host}:{port}");
    let (url, payload) = match protocol {
        "ollama-chat" => (
            format!("{base_url}/api/chat"),
            json!({
                "model": model.unwrap_or("llama3.1"),
                "stream": false,
                "messages": messages,
                "tools": tools,
                "options": {
                    "num_predict": MAX_OUTPUT_TOKENS,
                    "temperature": 0.1
                }
            }),
        ),
        "openai-chat" => (
            format!("{base_url}/v1/chat/completions"),
            json!({
                "model": model.unwrap_or("local-model"),
                "messages": messages,
                "tools": tools,
                "max_tokens": MAX_OUTPUT_TOKENS,
                "temperature": 0.1
            }),
        ),
        _ => return Err("Agent protocol is not qualified for MCP inference.".to_string()),
    };

    let client = build_inference_http_client(read_timeout)?;
    let send_fut = client.post(&url).json(&payload).send();
    let mut pinned_send = std::pin::pin!(send_fut);
    let response = RaceCancel {
        future: pinned_send.as_mut(),
        cancel,
    }
    .await
    .map_err(|()| "Session was cancelled.".to_string())?
    .map_err(|error| format!("Inference request failed: {error}"))?;

    if response.status().is_redirection() {
        return Err("HTTP redirects are disabled for local inference endpoints.".to_string());
    }
    if !response.status().is_success() {
        return Err(format!("Agent returned HTTP {}.", response.status().as_u16()));
    }

    if let Some(content_length) = response.content_length() {
        if content_length > MAX_RESPONSE_BYTES {
            return Err("Agent response exceeded the 1 MB safety limit.".to_string());
        }
    }

    let bytes_fut = response.bytes();
    let mut pinned_bytes = std::pin::pin!(bytes_fut);
    let bytes = RaceCancel {
        future: pinned_bytes.as_mut(),
        cancel,
    }
    .await
    .map_err(|()| "Session was cancelled.".to_string())?
    .map_err(|error| format!("Failed to read inference response: {error}"))?;

    if bytes.len() as u64 > MAX_RESPONSE_BYTES {
        return Err("Agent response exceeded the 1 MB safety limit.".to_string());
    }

    let body = String::from_utf8(bytes.to_vec())
        .map_err(|_| "Agent returned invalid UTF-8 response.".to_string())?;
    Ok(parse_inference_response(protocol, &body))
}

fn strip_markdown_json_fence(body: &str) -> &str {
    let trimmed = body.trim();
    if let Some(after_open) = trimmed.strip_prefix("```") {
        if let Some(newline_idx) = after_open.find('\n') {
            let inner = &after_open[newline_idx + 1..];
            if let Some(stripped) = inner.strip_suffix("```") {
                return stripped.trim();
            }
        }
    }
    trimmed
}

pub(super) fn parse_inference_response(protocol: &str, body: &str) -> InferenceModelTurn {
    let is_cli_protocol = protocol == "cli-mcp" || protocol == "cli-mcp-opt-in";
    let normalized = if is_cli_protocol {
        strip_markdown_json_fence(body)
    } else {
        body
    };
    let parsed = match serde_json::from_str::<Value>(normalized) {
        Ok(value) => value,
        Err(_) if is_cli_protocol && !normalized.trim_start().starts_with('{') => {
            return InferenceModelTurn::Text(normalized.trim().to_string());
        }
        Err(_) => {
            return InferenceModelTurn::MalformedJson("Response was not valid JSON.".to_string());
        }
    };

    let message = match protocol {
        "ollama-chat" => parsed.get("message"),
        "openai-chat" => parsed
            .get("choices")
            .and_then(|c| c.get(0))
            .and_then(|c| c.get("message")),
        "cli-mcp" | "cli-mcp-opt-in" => parsed
            .get("choices")
            .and_then(|c| c.get(0))
            .and_then(|c| c.get("message"))
            .or_else(|| parsed.get("message"))
            .or_else(|| {
                if parsed.get("tool_calls").is_some() || parsed.get("content").is_some() {
                    Some(&parsed)
                } else {
                    None
                }
            }),
        _ => None,
    };

    let Some(message) = message else {
        return InferenceModelTurn::MalformedJson(
            "Response missing assistant message envelope.".to_string(),
        );
    };

    if let Some(tool_calls) = message.get("tool_calls").and_then(Value::as_array) {
        if !tool_calls.is_empty() {
            let mut parsed_calls = Vec::with_capacity(tool_calls.len());
            for (idx, call) in tool_calls.iter().enumerate() {
                let Some(function) = call.get("function") else {
                    return InferenceModelTurn::MalformedJson(
                        "Tool call missing function object.".to_string(),
                    );
                };
                let Some(name) = function.get("name").and_then(Value::as_str) else {
                    return InferenceModelTurn::MalformedJson(
                        "Tool call missing function name.".to_string(),
                    );
                };
                let raw_args = function.get("arguments").cloned().unwrap_or(json!({}));
                let arguments = match raw_args {
                    Value::String(s) => match serde_json::from_str::<Value>(&s) {
                        Ok(v) => v,
                        Err(_) => {
                            return InferenceModelTurn::MalformedJson(
                                "Tool call arguments string was not valid JSON.".to_string(),
                            )
                        }
                    },
                    other => other,
                };
                let call_id = call
                    .get("id")
                    .and_then(Value::as_str)
                    .map(ToString::to_string)
                    .unwrap_or_else(|| format!("call_{idx}"));
                parsed_calls.push(RawModelToolCall {
                    call_id,
                    name: name.to_string(),
                    arguments,
                });
            }
            return InferenceModelTurn::ToolCalls(parsed_calls);
        }
    }

    if let Some(content) = message.get("content").and_then(Value::as_str) {
        return InferenceModelTurn::Text(content.to_string());
    }

    InferenceModelTurn::MalformedJson("Assistant message had neither tool_calls nor content.".to_string())
}
