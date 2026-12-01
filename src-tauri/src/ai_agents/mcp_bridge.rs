use super::mcp::{
    JsonRpcError, JsonRpcId, JsonRpcRequest, JsonRpcResponse, McpServer, JSONRPC_INTERNAL_ERROR,
    JSONRPC_PARSE_ERROR, MCP_PROTOCOL_VERSION,
};
use super::types::{
    ExternalMcpBridgeStatus, ExternalMcpToolCallEvent, SubmitExternalMcpToolResultInput,
};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::fs::{self, File, OpenOptions};
use std::io::{ErrorKind, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::mpsc::{self, SyncSender};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::Emitter;

pub(crate) const EXTERNAL_MCP_TOOL_CALL_EVENT: &str = "mcp-external-tool-call";
pub(crate) const DEFAULT_MCP_BRIDGE_PORT: u16 = 51672;
pub(crate) const MAX_HTTP_BODY_BYTES: usize = 256 * 1024;
const MAX_HTTP_HEADER_BYTES: usize = 16 * 1024;
const HTTP_READ_TIMEOUT: Duration = Duration::from_secs(5);
const TOOL_CALL_TIMEOUT: Duration = Duration::from_secs(30);

pub(crate) type ToolEventEmitter =
    Arc<dyn Fn(ExternalMcpToolCallEvent) -> Result<(), String> + Send + Sync>;

#[derive(Debug)]
struct ExternalToolResult {
    is_error: bool,
    content: Value,
    aborted: bool,
}

struct PendingToolCall {
    epoch: u64,
    sender: SyncSender<ExternalToolResult>,
}

struct BridgeInner {
    enabled: bool,
    epoch: u64,
    port: Option<u16>,
    token: Option<String>,
    config_path: Option<PathBuf>,
    fetchx_mcp_command_path: Option<String>,
    last_error: Option<String>,
    shutdown_flag: Option<Arc<AtomicBool>>,
    emitter: Option<ToolEventEmitter>,
    pending_calls: HashMap<String, PendingToolCall>,
    mcp_server: McpServer,
}

impl BridgeInner {
    fn new(config_path: Option<PathBuf>) -> Self {
        Self {
            enabled: false,
            epoch: 0,
            port: None,
            token: None,
            config_path,
            fetchx_mcp_command_path: resolve_fetchx_mcp_command_path(),
            last_error: None,
            shutdown_flag: None,
            emitter: None,
            pending_calls: HashMap::new(),
            mcp_server: McpServer::new(),
        }
    }

    fn status(&self) -> ExternalMcpBridgeStatus {
        let endpoint_url = self
            .port
            .filter(|_| self.enabled)
            .map(|port| format!("http://127.0.0.1:{port}/mcp"));
        ExternalMcpBridgeStatus {
            enabled: self.enabled,
            port: if self.enabled { self.port } else { None },
            endpoint_url,
            token: if self.enabled {
                self.token.clone()
            } else {
                None
            },
            mcp_bridge_config_path: self
                .config_path
                .as_ref()
                .map(|path| path.to_string_lossy().to_string()),
            fetchx_mcp_command_path: resolve_fetchx_mcp_command_path()
                .or_else(|| self.fetchx_mcp_command_path.clone()),
            last_error: self.last_error.clone(),
            epoch: self.epoch,
            protocol_version: MCP_PROTOCOL_VERSION.to_string(),
        }
    }

    fn abort_pending_calls(&mut self) {
        for (_, pending) in self.pending_calls.drain() {
            let _ = pending.sender.try_send(ExternalToolResult {
                is_error: true,
                content: json!({ "error": "External MCP bridge was disabled or rotated." }),
                aborted: true,
            });
        }
    }
}

#[derive(Clone)]
pub(crate) struct ExternalMcpBridgeManager {
    inner: Arc<Mutex<BridgeInner>>,
    request_seq: Arc<AtomicU64>,
}

impl Default for ExternalMcpBridgeManager {
    fn default() -> Self {
        Self::new()
    }
}

impl ExternalMcpBridgeManager {
    pub(crate) fn new() -> Self {
        Self {
            inner: Arc::new(Mutex::new(BridgeInner::new(default_bridge_config_path()))),
            request_seq: Arc::new(AtomicU64::new(1)),
        }
    }

    #[cfg(test)]
    pub(crate) fn with_config_path(config_path: PathBuf) -> Self {
        Self {
            inner: Arc::new(Mutex::new(BridgeInner::new(Some(config_path)))),
            request_seq: Arc::new(AtomicU64::new(1)),
        }
    }

    pub(crate) fn status(&self) -> Result<ExternalMcpBridgeStatus, String> {
        let guard = self
            .inner
            .lock()
            .map_err(|_| "External MCP bridge lock poisoned.".to_string())?;
        Ok(guard.status())
    }

    pub(crate) fn enable(
        &self,
        app_handle: tauri::AppHandle,
    ) -> Result<ExternalMcpBridgeStatus, String> {
        let emitter: ToolEventEmitter = Arc::new(move |event| {
            app_handle
                .emit(EXTERNAL_MCP_TOOL_CALL_EVENT, event)
                .map_err(|err| format!("Failed to emit external MCP tool call event: {err}"))
        });
        self.enable_with_emitter(emitter)
    }

    pub(crate) fn enable_with_emitter(
        &self,
        emitter: ToolEventEmitter,
    ) -> Result<ExternalMcpBridgeStatus, String> {
        {
            let guard = self
                .inner
                .lock()
                .map_err(|_| "External MCP bridge lock poisoned.".to_string())?;
            if guard.enabled {
                return Ok(guard.status());
            }
        }

        let listener = bind_loopback_listener(DEFAULT_MCP_BRIDGE_PORT)?;
        listener
            .set_nonblocking(true)
            .map_err(|err| format!("Failed to configure nonblocking MCP listener: {err}"))?;
        let port = listener
            .local_addr()
            .map_err(|err| format!("Failed to read bound MCP port: {err}"))?
            .port();
        let token = generate_bearer_token()?;
        let shutdown_flag = Arc::new(AtomicBool::new(false));

        let status = {
            let mut guard = self
                .inner
                .lock()
                .map_err(|_| "External MCP bridge lock poisoned.".to_string())?;
            if guard.enabled {
                return Ok(guard.status());
            }

            if let Some(config_path) = guard.config_path.clone() {
                if let Err(err) = write_bridge_config(&config_path, port, &token) {
                    guard.last_error = Some(err.clone());
                    return Err(err);
                }
            }

            guard.epoch = guard.epoch.saturating_add(1);
            guard.enabled = true;
            guard.port = Some(port);
            guard.token = Some(token);
            guard.last_error = None;
            guard.shutdown_flag = Some(Arc::clone(&shutdown_flag));
            guard.emitter = Some(emitter);
            guard.mcp_server = McpServer::new();
            guard.abort_pending_calls();
            guard.status()
        };

        let manager = self.clone();
        thread::spawn(move || {
            run_accept_loop(listener, manager, shutdown_flag);
        });

        Ok(status)
    }

    pub(crate) fn disable(&self) -> Result<ExternalMcpBridgeStatus, String> {
        let mut guard = self
            .inner
            .lock()
            .map_err(|_| "External MCP bridge lock poisoned.".to_string())?;

        if let Some(flag) = guard.shutdown_flag.take() {
            flag.store(true, Ordering::SeqCst);
        }
        guard.enabled = false;
        guard.epoch = guard.epoch.saturating_add(1);
        guard.port = None;
        guard.token = None;
        guard.emitter = None;
        guard.mcp_server = McpServer::new();
        guard.abort_pending_calls();

        if let Some(config_path) = guard.config_path.as_ref() {
            remove_bridge_config(config_path);
        }

        Ok(guard.status())
    }

    pub(crate) fn rotate_token(&self) -> Result<ExternalMcpBridgeStatus, String> {
        let new_token = generate_bearer_token()?;
        let mut guard = self
            .inner
            .lock()
            .map_err(|_| "External MCP bridge lock poisoned.".to_string())?;

        if !guard.enabled {
            return Err("External MCP bridge is not enabled.".to_string());
        }
        let port = guard
            .port
            .ok_or_else(|| "External MCP bridge port is unavailable.".to_string())?;

        if let Some(config_path) = guard.config_path.clone() {
            if let Err(err) = write_bridge_config(&config_path, port, &new_token) {
                guard.last_error = Some(err.clone());
                return Err(err);
            }
        }

        guard.epoch = guard.epoch.saturating_add(1);
        guard.token = Some(new_token);
        guard.last_error = None;
        guard.mcp_server = McpServer::new();
        guard.abort_pending_calls();

        Ok(guard.status())
    }

    pub(crate) fn submit_tool_result(
        &self,
        input: SubmitExternalMcpToolResultInput,
    ) -> Result<(), String> {
        let (pending, current_epoch, enabled) = {
            let mut guard = self
                .inner
                .lock()
                .map_err(|_| "External MCP bridge lock poisoned.".to_string())?;
            (
                guard.pending_calls.remove(&input.request_id),
                guard.epoch,
                guard.enabled,
            )
        };

        let Some(pending) = pending else {
            return Err("No pending external MCP tool call for requestId.".to_string());
        };

        if !enabled || pending.epoch != current_epoch {
            return Err("External MCP tool call epoch is no longer active.".to_string());
        }

        let _ = pending.sender.try_send(ExternalToolResult {
            is_error: input.is_error,
            content: input.content,
            aborted: false,
        });
        Ok(())
    }

    pub(crate) fn cleanup_on_exit(&self) {
        let _ = self.disable();
    }
}

impl Drop for ExternalMcpBridgeManager {
    fn drop(&mut self) {
        if Arc::strong_count(&self.inner) == 1 {
            self.cleanup_on_exit();
        }
    }
}

fn run_accept_loop(
    listener: TcpListener,
    manager: ExternalMcpBridgeManager,
    shutdown_flag: Arc<AtomicBool>,
) {
    while !shutdown_flag.load(Ordering::SeqCst) {
        match listener.accept() {
            Ok((stream, _)) => {
                let conn_manager = manager.clone();
                thread::spawn(move || {
                    handle_http_connection(stream, conn_manager);
                });
            }
            Err(err) if err.kind() == ErrorKind::WouldBlock => {
                thread::sleep(Duration::from_millis(20));
            }
            Err(_) => {
                break;
            }
        }
    }
}

struct ParsedHttpRequest {
    method: String,
    target: String,
    headers: HashMap<String, String>,
    body: Vec<u8>,
}

fn bind_loopback_listener(preferred_port: u16) -> Result<TcpListener, String> {
    if preferred_port > 0 {
        if let Ok(listener) = TcpListener::bind(("127.0.0.1", preferred_port)) {
            return Ok(listener);
        }
    }
    TcpListener::bind("127.0.0.1:0")
        .map_err(|err| format!("Failed to bind loopback MCP listener: {err}"))
}

fn read_http_request(stream: &mut TcpStream) -> Result<ParsedHttpRequest, (u16, &'static str)> {
    let _ = stream.set_read_timeout(Some(HTTP_READ_TIMEOUT));
    let mut buffer = Vec::with_capacity(4096);
    let mut chunk = [0u8; 2048];
    let header_end;

    loop {
        if let Some(pos) = find_header_end(&buffer) {
            header_end = pos;
            break;
        }
        if buffer.len() >= MAX_HTTP_HEADER_BYTES {
            return Err((431, "Request Header Fields Too Large"));
        }
        match stream.read(&mut chunk) {
            Ok(0) => return Err((400, "Bad Request")),
            Ok(n) => buffer.extend_from_slice(&chunk[..n]),
            Err(_) => return Err((400, "Bad Request")),
        }
    }

    let header_bytes = &buffer[..header_end];
    let header_str = std::str::from_utf8(header_bytes).map_err(|_| (400, "Bad Request"))?;
    let mut lines = header_str.split("\r\n");
    let request_line = lines.next().ok_or((400, "Bad Request"))?;
    let mut parts = request_line.split_whitespace();
    let method = parts.next().ok_or((400, "Bad Request"))?.to_string();
    let target = parts.next().ok_or((400, "Bad Request"))?.to_string();
    let _version = parts.next().ok_or((400, "Bad Request"))?;

    let mut headers = HashMap::new();
    for line in lines {
        if line.is_empty() {
            continue;
        }
        if let Some((name, value)) = line.split_once(':') {
            headers.insert(name.trim().to_ascii_lowercase(), value.trim().to_string());
        }
    }

    let content_length = match headers.get("content-length") {
        Some(raw) => raw.parse::<usize>().map_err(|_| (400, "Bad Request"))?,
        None => 0,
    };
    if content_length > MAX_HTTP_BODY_BYTES {
        return Err((413, "Payload Too Large"));
    }

    let body_start = header_end + 4;
    let mut body = Vec::with_capacity(content_length);
    if buffer.len() > body_start {
        body.extend_from_slice(&buffer[body_start..]);
    }
    while body.len() < content_length {
        let remaining = content_length - body.len();
        let read_size = remaining.min(chunk.len());
        match stream.read(&mut chunk[..read_size]) {
            Ok(0) => return Err((400, "Bad Request")),
            Ok(n) => body.extend_from_slice(&chunk[..n]),
            Err(_) => return Err((400, "Bad Request")),
        }
    }
    if body.len() > MAX_HTTP_BODY_BYTES {
        return Err((413, "Payload Too Large"));
    }
    body.truncate(content_length);

    Ok(ParsedHttpRequest {
        method,
        target,
        headers,
        body,
    })
}

fn find_header_end(buf: &[u8]) -> Option<usize> {
    buf.windows(4).position(|window| window == b"\r\n\r\n")
}

fn handle_http_connection(mut stream: TcpStream, manager: ExternalMcpBridgeManager) {
    let request = match read_http_request(&mut stream) {
        Ok(req) => req,
        Err((status, reason)) => {
            write_http_response(&mut stream, status, reason, b"");
            return;
        }
    };

    let (enabled, expected_port, expected_token) = {
        let Ok(guard) = manager.inner.lock() else {
            write_http_response(&mut stream, 500, "Internal Server Error", b"");
            return;
        };
        (guard.enabled, guard.port, guard.token.clone())
    };

    if !enabled {
        write_http_response(&mut stream, 503, "Service Unavailable", b"");
        return;
    }

    let Some(port) = expected_port else {
        write_http_response(&mut stream, 503, "Service Unavailable", b"");
        return;
    };

    if !is_valid_loopback_host(request.headers.get("host").map(String::as_str), port) {
        write_http_response(&mut stream, 403, "Forbidden", b"");
        return;
    }

    if request.headers.contains_key("origin") {
        write_http_response(&mut stream, 403, "Forbidden", b"");
        return;
    }

    let (path, has_query) = match request.target.split_once('?') {
        Some((p, _)) => (p, true),
        None => (request.target.as_str(), false),
    };

    if request.method != "POST" {
        write_http_response(&mut stream, 405, "Method Not Allowed", b"");
        return;
    }
    if path != "/mcp" {
        write_http_response(&mut stream, 404, "Not Found", b"");
        return;
    }
    if has_query {
        write_http_response(&mut stream, 401, "Unauthorized", b"");
        return;
    }

    let Some(expected_token) = expected_token else {
        write_http_response(&mut stream, 401, "Unauthorized", b"");
        return;
    };
    let auth_header = request
        .headers
        .get("authorization")
        .map(String::as_str)
        .unwrap_or("");
    let Some(provided_token) = auth_header.strip_prefix("Bearer ") else {
        write_http_response(&mut stream, 401, "Unauthorized", b"");
        return;
    };
    if !constant_time_eq(provided_token.as_bytes(), expected_token.as_bytes()) {
        write_http_response(&mut stream, 401, "Unauthorized", b"");
        return;
    }

    let body_str = match std::str::from_utf8(&request.body) {
        Ok(s) => s,
        Err(_) => {
            let err_resp = jsonrpc_error(None, JSONRPC_PARSE_ERROR, "Invalid UTF-8 payload.");
            write_json_response(&mut stream, &err_resp);
            return;
        }
    };

    let rpc_req: JsonRpcRequest = match serde_json::from_str(body_str) {
        Ok(req) => req,
        Err(_) => {
            let err_resp = jsonrpc_error(
                None,
                JSONRPC_PARSE_ERROR,
                "Parse error: invalid JSON-RPC payload.",
            );
            write_json_response(&mut stream, &err_resp);
            return;
        }
    };

    if rpc_req.method == "notifications/cancelled" {
        // Do not poison the shared bridge McpServer's cancelled_requests set across concurrent clients.
        write_http_response(&mut stream, 204, "No Content", b"");
        return;
    }

    if rpc_req.method == "tools/call" {
        let response = dispatch_external_tool_call(&manager, rpc_req);
        write_json_response(&mut stream, &response);
        return;
    }

    let maybe_resp = {
        let Ok(mut guard) = manager.inner.lock() else {
            write_http_response(&mut stream, 500, "Internal Server Error", b"");
            return;
        };
        guard.mcp_server.handle_request(rpc_req)
    };

    match maybe_resp {
        Some(resp) => write_json_response(&mut stream, &resp),
        None => write_http_response(&mut stream, 204, "No Content", b""),
    }
}

fn dispatch_external_tool_call(
    manager: &ExternalMcpBridgeManager,
    rpc_req: JsonRpcRequest,
) -> JsonRpcResponse {
    let req_id = rpc_req.id.clone();
    let (validated_resp, emitter, epoch) = {
        let Ok(mut guard) = manager.inner.lock() else {
            return jsonrpc_error(req_id, JSONRPC_INTERNAL_ERROR, "Bridge lock poisoned.");
        };
        if !guard.enabled {
            return jsonrpc_error(
                req_id,
                JSONRPC_INTERNAL_ERROR,
                "External MCP bridge is disabled.",
            );
        }
        let resp = guard.mcp_server.handle_request(rpc_req);
        (resp, guard.emitter.clone(), guard.epoch)
    };

    let Some(validated_resp) = validated_resp else {
        return jsonrpc_error(req_id, JSONRPC_INTERNAL_ERROR, "Missing tool call result.");
    };
    if validated_resp.error.is_some() {
        return validated_resp;
    }

    let Some(result_val) = validated_resp.result else {
        return jsonrpc_error(req_id, JSONRPC_INTERNAL_ERROR, "Missing validated tool.");
    };
    let tool_name = result_val
        .get("tool")
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_string();
    let tool_args = result_val
        .get("arguments")
        .cloned()
        .unwrap_or_else(|| json!({}));

    let Some(emitter) = emitter else {
        return jsonrpc_error(
            req_id,
            JSONRPC_INTERNAL_ERROR,
            "No external MCP event emitter registered.",
        );
    };

    let seq = manager.request_seq.fetch_add(1, Ordering::Relaxed);
    let request_id = format!("ext-req-{epoch}-{seq}");
    let operation_id = format!("ext-op-{epoch}-{seq}");
    let (tx, rx) = mpsc::sync_channel(1);

    {
        let Ok(mut guard) = manager.inner.lock() else {
            return jsonrpc_error(req_id, JSONRPC_INTERNAL_ERROR, "Bridge lock poisoned.");
        };
        if !guard.enabled || guard.epoch != epoch {
            return jsonrpc_error(
                req_id,
                JSONRPC_INTERNAL_ERROR,
                "External MCP bridge was disabled or rotated.",
            );
        }
        guard
            .pending_calls
            .insert(request_id.clone(), PendingToolCall { epoch, sender: tx });
    }

    let event = ExternalMcpToolCallEvent {
        request_id: request_id.clone(),
        operation_id,
        name: tool_name,
        arguments: tool_args,
    };

    if let Err(err) = emitter(event) {
        if let Ok(mut guard) = manager.inner.lock() {
            guard.pending_calls.remove(&request_id);
        }
        return jsonrpc_error(req_id, JSONRPC_INTERNAL_ERROR, &err);
    }

    match rx.recv_timeout(TOOL_CALL_TIMEOUT) {
        Ok(tool_result) => {
            if tool_result.aborted {
                return jsonrpc_error(
                    req_id,
                    JSONRPC_INTERNAL_ERROR,
                    "External MCP bridge was disabled or rotated.",
                );
            }
            let Ok(guard) = manager.inner.lock() else {
                return jsonrpc_error(req_id, JSONRPC_INTERNAL_ERROR, "Bridge lock poisoned.");
            };
            if !guard.enabled || guard.epoch != epoch {
                return jsonrpc_error(
                    req_id,
                    JSONRPC_INTERNAL_ERROR,
                    "External MCP bridge was disabled or rotated.",
                );
            }
            if let Err(err) = McpServer::validate_tool_output_size(&tool_result.content) {
                return JsonRpcResponse {
                    jsonrpc: "2.0".to_string(),
                    id: req_id,
                    result: None,
                    error: Some(err),
                };
            }

            let text = match &tool_result.content {
                Value::String(s) => s.clone(),
                other => serde_json::to_string(other).unwrap_or_else(|_| "{}".to_string()),
            };
            let result = if tool_result.content.is_object() {
                json!({
                    "content": [{ "type": "text", "text": text }],
                    "structuredContent": tool_result.content,
                    "isError": tool_result.is_error,
                })
            } else {
                json!({
                    "content": [{ "type": "text", "text": text }],
                    "isError": tool_result.is_error,
                })
            };

            JsonRpcResponse {
                jsonrpc: "2.0".to_string(),
                id: req_id,
                result: Some(result),
                error: None,
            }
        }
        Err(_) => {
            if let Ok(mut guard) = manager.inner.lock() {
                guard.pending_calls.remove(&request_id);
            }
            jsonrpc_error(
                req_id,
                JSONRPC_INTERNAL_ERROR,
                "External MCP tool call timed out after 30s.",
            )
        }
    }
}

fn jsonrpc_error(id: Option<JsonRpcId>, code: i64, message: &str) -> JsonRpcResponse {
    JsonRpcResponse {
        jsonrpc: "2.0".to_string(),
        id,
        result: None,
        error: Some(JsonRpcError {
            code,
            message: message.to_string(),
            data: None,
        }),
    }
}

fn write_json_response(stream: &mut TcpStream, response: &JsonRpcResponse) {
    let body = serde_json::to_vec(response).unwrap_or_else(|_| {
        br#"{"jsonrpc":"2.0","id":null,"error":{"code":-32603,"message":"Serialization error"}}"#
            .to_vec()
    });
    write_http_response(stream, 200, "OK", &body);
}

fn write_http_response(stream: &mut TcpStream, status: u16, reason: &str, body: &[u8]) {
    let content_type_header = if body.is_empty() {
        ""
    } else {
        "Content-Type: application/json\r\n"
    };
    let head = format!(
        "HTTP/1.1 {status} {reason}\r\n{content_type_header}Content-Length: {}\r\nConnection: close\r\nCache-Control: no-store\r\n\r\n",
        body.len()
    );
    let _ = stream.write_all(head.as_bytes());
    if !body.is_empty() {
        let _ = stream.write_all(body);
    }
    let _ = stream.flush();
}

fn is_valid_loopback_host(host: Option<&str>, port: u16) -> bool {
    let Some(host) = host else {
        return false;
    };
    let normalized = host.trim().to_ascii_lowercase();
    normalized == format!("127.0.0.1:{port}") || normalized == format!("localhost:{port}")
}

pub(crate) fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    let mut diff = 0u8;
    for (&x, &y) in a.iter().zip(b.iter()) {
        diff |= x ^ y;
    }
    diff == 0
}

fn generate_bearer_token() -> Result<String, String> {
    let mut bytes = [0u8; 32];
    fill_os_random(&mut bytes)?;
    let mut hex = String::with_capacity(64);
    for byte in bytes {
        hex.push_str(&format!("{byte:02x}"));
    }
    Ok(hex)
}

#[cfg(unix)]
fn fill_os_random(buf: &mut [u8]) -> Result<(), String> {
    let mut file = File::open("/dev/urandom")
        .map_err(|err| format!("Failed to open /dev/urandom for CSPRNG token: {err}"))?;
    file.read_exact(buf)
        .map_err(|err| format!("Failed to read OS CSPRNG bytes: {err}"))
}

#[cfg(windows)]
fn fill_os_random(buf: &mut [u8]) -> Result<(), String> {
    #[link(name = "bcrypt")]
    extern "system" {
        fn BCryptGenRandom(
            h_algorithm: *mut core::ffi::c_void,
            pb_buffer: *mut u8,
            cb_buffer: u32,
            dw_flags: u32,
        ) -> i32;
    }
    const BCRYPT_USE_SYSTEM_PREFERRED_RNG: u32 = 0x0000_0002;
    let status = unsafe {
        BCryptGenRandom(
            core::ptr::null_mut(),
            buf.as_mut_ptr(),
            buf.len() as u32,
            BCRYPT_USE_SYSTEM_PREFERRED_RNG,
        )
    };
    if status < 0 {
        return Err(format!("BCryptGenRandom failed with status {status}"));
    }
    Ok(())
}

#[cfg(not(any(unix, windows)))]
fn fill_os_random(buf: &mut [u8]) -> Result<(), String> {
    use std::collections::hash_map::RandomState;
    use std::hash::{BuildHasher, Hasher};
    let mut offset = 0;
    while offset < buf.len() {
        let mut hasher = RandomState::new().build_hasher();
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        hasher.write_u128(nanos);
        let val = hasher.finish().to_le_bytes();
        let take = (buf.len() - offset).min(val.len());
        buf[offset..offset + take].copy_from_slice(&val[..take]);
        offset += take;
    }
    Ok(())
}

fn default_bridge_config_path() -> Option<PathBuf> {
    let home = std::env::var_os("HOME").or_else(|| std::env::var_os("USERPROFILE"))?;
    Some(PathBuf::from(home).join(".fetchx").join("mcp-bridge.json"))
}

fn fetchx_mcp_binary_name() -> &'static str {
    if cfg!(windows) {
        "fetchx-mcp.exe"
    } else {
        "fetchx-mcp"
    }
}

fn find_existing_binary_in_dirs(dirs: impl IntoIterator<Item = PathBuf>, bin_name: &str) -> Option<String> {
    for dir in dirs {
        let candidate = dir.join(bin_name);
        if candidate.is_file() {
            return Some(candidate.to_string_lossy().to_string());
        }
    }
    None
}

fn resolve_fetchx_mcp_command_path() -> Option<String> {
    let bin_name = fetchx_mcp_binary_name();
    let mut candidate_dirs: Vec<PathBuf> = Vec::new();

    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            candidate_dirs.push(dir.to_path_buf());
            if let Some(target_dir) = dir.parent() {
                if dir.file_name().is_some_and(|n| n == "debug" || n == "release") {
                    candidate_dirs.push(target_dir.join("release"));
                    candidate_dirs.push(target_dir.join("debug"));
                }
            }
        }
    }

    if let Some(home) = std::env::var_os("HOME").or_else(|| std::env::var_os("USERPROFILE")) {
        let home_path = PathBuf::from(home);
        candidate_dirs.push(home_path.join(".local").join("bin"));
        candidate_dirs.push(home_path.join(".cargo").join("bin"));
    }

    if let Some(path_var) = std::env::var_os("PATH") {
        candidate_dirs.extend(std::env::split_paths(&path_var));
    }

    find_existing_binary_in_dirs(candidate_dirs, bin_name)
}

fn write_bridge_config(config_path: &Path, port: u16, token: &str) -> Result<(), String> {
    let parent = config_path
        .parent()
        .ok_or_else(|| "Invalid MCP bridge config path.".to_string())?;
    fs::create_dir_all(parent)
        .map_err(|err| format!("Failed to create MCP bridge config directory: {err}"))?;

    let created_at = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let payload = json!({
        "version": 1,
        "port": port,
        "url": format!("http://127.0.0.1:{port}/mcp"),
        "token": token,
        "pid": std::process::id(),
        "protocolVersion": MCP_PROTOCOL_VERSION,
        "createdAt": created_at,
    });
    let serialized = serde_json::to_vec_pretty(&payload)
        .map_err(|err| format!("Failed to serialize MCP bridge config: {err}"))?;

    let tmp_path = parent.join(format!(
        ".mcp-bridge.json.tmp.{}.{}",
        std::process::id(),
        created_at
    ));

    #[cfg(unix)]
    {
        use std::os::unix::fs::{OpenOptionsExt, PermissionsExt};
        let mut file = OpenOptions::new()
            .create(true)
            .write(true)
            .truncate(true)
            .mode(0o600)
            .open(&tmp_path)
            .map_err(|err| format!("Failed to create temp MCP bridge config: {err}"))?;
        file.write_all(&serialized)
            .map_err(|err| format!("Failed to write temp MCP bridge config: {err}"))?;
        file.sync_all()
            .map_err(|err| format!("Failed to sync temp MCP bridge config: {err}"))?;
        fs::set_permissions(&tmp_path, fs::Permissions::from_mode(0o600))
            .map_err(|err| format!("Failed to set 0600 permissions on MCP bridge config: {err}"))?;
    }

    #[cfg(not(unix))]
    {
        let mut file = OpenOptions::new()
            .create(true)
            .write(true)
            .truncate(true)
            .open(&tmp_path)
            .map_err(|err| format!("Failed to create temp MCP bridge config: {err}"))?;
        file.write_all(&serialized)
            .map_err(|err| format!("Failed to write temp MCP bridge config: {err}"))?;
        file.sync_all()
            .map_err(|err| format!("Failed to sync temp MCP bridge config: {err}"))?;
    }

    fs::rename(&tmp_path, config_path)
        .map_err(|err| format!("Failed to atomically install MCP bridge config: {err}"))?;

    Ok(())
}

fn remove_bridge_config(config_path: &Path) {
    if config_path.exists() {
        let _ = fs::remove_file(config_path);
    }
}
