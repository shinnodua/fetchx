use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashSet;

pub(crate) const MCP_PROTOCOL_VERSION: &str = "2025-11-25";
pub(crate) const SUPPORTED_MCP_PROTOCOL_VERSIONS: &[&str] = &[
    "2025-11-25",
    "2025-06-18",
    "2025-03-26",
    "2024-11-05",
];
pub(crate) const MAX_JSON_DEPTH: usize = 8;
pub(crate) const MAX_STRING_BYTES: usize = 16_384;
pub(crate) const MAX_SHORT_STRING_BYTES: usize = 256;
pub(crate) const MAX_ARRAY_LEN: usize = 100;
pub(crate) const MAX_TOOL_RESULT_BYTES: usize = 65_536; // 64 KiB
pub(crate) const MAX_TASK_OUTPUT_BYTES: usize = 262_144; // 256 KiB

#[allow(dead_code)]
pub(crate) const JSONRPC_PARSE_ERROR: i64 = -32700;
pub(crate) const JSONRPC_INVALID_REQUEST: i64 = -32600;
pub(crate) const JSONRPC_METHOD_NOT_FOUND: i64 = -32601;
pub(crate) const JSONRPC_INVALID_PARAMS: i64 = -32602;
pub(crate) const JSONRPC_INTERNAL_ERROR: i64 = -32603;

pub(crate) const P0_TOOLS: &[&str] = &[
    "ui.get_context",
    "collections.list",
    "requests.search",
    "requests.open",
    "requests.create_draft",
    "requests.patch_draft",
    "requests.import_curl",
    "collections.create",
    "collections.rename",
    "requests.save_to_collection",
    "ui.show_request_section",
    "ui.show_response",
    "ui.show_logs",
    "ui.show_search",
];

#[cfg(test)]
pub(crate) const MCP_TOOL_NAMES: &[&str] = &[
    "ui_get_context",
    "collections_list",
    "requests_search",
    "requests_open",
    "requests_create_draft",
    "requests_patch_draft",
    "requests_import_curl",
    "collections_create",
    "collections_rename",
    "requests_save_to_collection",
    "ui_show_request_section",
    "ui_show_response",
    "ui_show_logs",
    "ui_show_search",
];

pub(crate) fn canonical_tool_name(name: &str) -> Option<&'static str> {
    match name {
        "ui.get_context" | "ui_get_context" => Some("ui.get_context"),
        "collections.list" | "collections_list" => Some("collections.list"),
        "requests.search" | "requests_search" => Some("requests.search"),
        "requests.open" | "requests_open" => Some("requests.open"),
        "requests.create_draft" | "requests_create_draft" => Some("requests.create_draft"),
        "requests.patch_draft" | "requests_patch_draft" => Some("requests.patch_draft"),
        "requests.import_curl" | "requests_import_curl" => Some("requests.import_curl"),
        "collections.create" | "collections_create" => Some("collections.create"),
        "collections.rename" | "collections_rename" => Some("collections.rename"),
        "requests.save_to_collection" | "requests_save_to_collection" => {
            Some("requests.save_to_collection")
        }
        "ui.show_request_section" | "ui_show_request_section" => Some("ui.show_request_section"),
        "ui.show_response" | "ui_show_response" => Some("ui.show_response"),
        "ui.show_logs" | "ui_show_logs" => Some("ui.show_logs"),
        "ui.show_search" | "ui_show_search" => Some("ui.show_search"),
        _ => None,
    }
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, Eq, Hash)]
#[serde(untagged)]
pub(crate) enum JsonRpcId {
    Number(i64),
    String(String),
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct JsonRpcRequest {
    pub(crate) jsonrpc: String,
    #[serde(default)]
    pub(crate) id: Option<JsonRpcId>,
    pub(crate) method: String,
    #[serde(default)]
    pub(crate) params: Option<Value>,
}

#[derive(Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct JsonRpcResponse {
    pub(crate) jsonrpc: String,
    pub(crate) id: Option<JsonRpcId>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) result: Option<Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) error: Option<JsonRpcError>,
}

#[derive(Debug, Serialize, Deserialize, PartialEq)]
pub(crate) struct JsonRpcError {
    pub(crate) code: i64,
    pub(crate) message: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) data: Option<Value>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct InitializeParams {
    protocol_version: String,
    #[serde(default)]
    #[allow(dead_code)]
    capabilities: ClientCapabilities,
    client_info: ClientInfo,
}

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ClientCapabilities {
    #[serde(default)]
    #[allow(dead_code)]
    roots: Option<Value>,
    #[serde(default)]
    #[allow(dead_code)]
    sampling: Option<Value>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ClientInfo {
    name: String,
    version: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ToolsListParams {
    #[serde(default)]
    #[allow(dead_code)]
    cursor: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ToolsCallParams {
    name: String,
    #[serde(default = "default_empty_object")]
    arguments: Value,
}

fn default_empty_object() -> Value {
    json!({})
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct CancelledParams {
    request_id: JsonRpcId,
    #[serde(default)]
    #[allow(dead_code)]
    reason: Option<String>,
}

// --- Strict P0 Tool Input Structs ---

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct KeyValueParam {
    pub(crate) key: String,
    pub(crate) value: String,
    #[serde(default = "default_true")]
    pub(crate) enabled: bool,
}

fn default_true() -> bool {
    true
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct UiGetContextInput {}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct CollectionsListInput {
    #[serde(default)]
    pub(crate) cursor: Option<String>,
    #[serde(default)]
    pub(crate) limit: Option<u32>,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct RequestsSearchInput {
    pub(crate) query: String,
    #[serde(default)]
    pub(crate) collection_id: Option<String>,
    #[serde(default)]
    pub(crate) limit: Option<u32>,
    #[serde(default)]
    pub(crate) offset: Option<u32>,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct RequestsOpenInput {
    pub(crate) request_id: String,
    #[serde(default)]
    pub(crate) expected_revision: Option<u64>,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct RequestsCreateDraftInput {
    pub(crate) name: String,
    pub(crate) method: String,
    pub(crate) url: String,
    #[serde(default)]
    pub(crate) collection_id: Option<String>,
    #[serde(default)]
    pub(crate) headers: Option<Vec<KeyValueParam>>,
    #[serde(default)]
    pub(crate) query_params: Option<Vec<KeyValueParam>>,
    #[serde(default)]
    pub(crate) body: Option<String>,
    #[serde(default)]
    pub(crate) description: Option<String>,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct RequestsPatchDraftInput {
    pub(crate) request_id: String,
    pub(crate) expected_revision: u64,
    #[serde(default)]
    pub(crate) name: Option<String>,
    #[serde(default)]
    pub(crate) method: Option<String>,
    #[serde(default)]
    pub(crate) url: Option<String>,
    #[serde(default)]
    pub(crate) headers: Option<Vec<KeyValueParam>>,
    #[serde(default)]
    pub(crate) query_params: Option<Vec<KeyValueParam>>,
    #[serde(default)]
    pub(crate) body: Option<String>,
    #[serde(default)]
    pub(crate) description: Option<String>,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct RequestsImportCurlInput {
    pub(crate) curl: String,
    #[serde(default)]
    pub(crate) collection_id: Option<String>,
    #[serde(default)]
    pub(crate) name: Option<String>,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct CollectionsCreateInput {
    pub(crate) name: String,
    #[serde(default)]
    pub(crate) description: Option<String>,
    #[serde(default)]
    pub(crate) parent_collection_id: Option<String>,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct CollectionsRenameInput {
    pub(crate) collection_id: String,
    pub(crate) name: String,
    #[serde(default)]
    pub(crate) expected_revision: Option<u64>,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct RequestsSaveToCollectionInput {
    pub(crate) request_id: String,
    pub(crate) collection_id: String,
    pub(crate) expected_revision: u64,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub(crate) enum RequestSection {
    Params,
    Headers,
    Auth,
    Body,
    Settings,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct UiShowRequestSectionInput {
    pub(crate) request_id: String,
    pub(crate) section: RequestSection,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub(crate) enum ResponseViewMode {
    Pretty,
    Raw,
    Headers,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct UiShowResponseInput {
    pub(crate) request_id: String,
    #[serde(default)]
    pub(crate) mode: Option<ResponseViewMode>,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct UiShowLogsInput {
    #[serde(default)]
    pub(crate) request_id: Option<String>,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct UiShowSearchInput {
    #[serde(default)]
    pub(crate) query: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum LifecycleState {
    Uninitialized,
    Initializing,
    Initialized,
}

#[derive(Debug)]
pub(crate) struct McpServer {
    state: LifecycleState,
    cancelled_requests: HashSet<JsonRpcId>,
    total_output_bytes: usize,
}

impl Default for McpServer {
    fn default() -> Self {
        Self::new()
    }
}

impl McpServer {
    pub(crate) fn new() -> Self {
        Self {
            state: LifecycleState::Uninitialized,
            cancelled_requests: HashSet::new(),
            total_output_bytes: 0,
        }
    }

    #[allow(dead_code)]
    pub(crate) fn is_request_cancelled(&self, id: &JsonRpcId) -> bool {
        self.cancelled_requests.contains(id)
    }

    pub(crate) fn validate_tool_output_size(output: &Value) -> Result<usize, JsonRpcError> {
        let serialized_len = serde_json::to_vec(output)
            .map(|bytes| bytes.len())
            .unwrap_or(MAX_TOOL_RESULT_BYTES + 1);
        if serialized_len > MAX_TOOL_RESULT_BYTES {
            return Err(JsonRpcError {
                code: JSONRPC_INTERNAL_ERROR,
                message: "Tool result exceeded the 64 KiB output cap.".to_string(),
                data: None,
            });
        }
        Ok(serialized_len)
    }

    pub(crate) fn record_tool_output_bytes(&mut self, output: &Value) -> Result<(), JsonRpcError> {
        let serialized_len = Self::validate_tool_output_size(output)?;
        if self.total_output_bytes.saturating_add(serialized_len) > MAX_TASK_OUTPUT_BYTES {
            return Err(JsonRpcError {
                code: JSONRPC_INTERNAL_ERROR,
                message: "Task tool output exceeded the 256 KiB total cap.".to_string(),
                data: None,
            });
        }
        self.total_output_bytes += serialized_len;
        Ok(())
    }

    #[allow(dead_code)]
    pub(crate) fn handle_raw_json(&mut self, raw: &str) -> Option<JsonRpcResponse> {
        let request: JsonRpcRequest = match serde_json::from_str(raw) {
            Ok(req) => req,
            Err(_) => {
                return Some(Self::error_response(
                    None,
                    JSONRPC_PARSE_ERROR,
                    "Parse error: invalid JSON-RPC payload.",
                ));
            }
        };
        self.handle_request(request)
    }

    pub(crate) fn handle_request(&mut self, req: JsonRpcRequest) -> Option<JsonRpcResponse> {
        if req.jsonrpc != "2.0" || req.method.trim().is_empty() {
            return Some(Self::error_response(
                req.id,
                JSONRPC_INVALID_REQUEST,
                "Invalid Request: jsonrpc must be '2.0' and method must be non-empty.",
            ));
        }

        if let Some(params) = &req.params {
            if let Err(err) = check_value_bounds(params, 0) {
                return Some(Self::error_response(
                    req.id,
                    JSONRPC_INVALID_PARAMS,
                    &err,
                ));
            }
        }

        if let Some(id) = &req.id {
            if self.cancelled_requests.remove(id) {
                return Some(Self::error_response(
                    req.id,
                    JSONRPC_INTERNAL_ERROR,
                    "Request was cancelled.",
                ));
            }
        }

        match req.method.as_str() {
            "initialize" => Some(self.handle_initialize(req.id, req.params)),
            "ping" => Some(Self::ok_response(req.id, json!({}))),
            "notifications/initialized" => {
                if self.state == LifecycleState::Initializing {
                    self.state = LifecycleState::Initialized;
                }
                None
            }
            "notifications/cancelled" => {
                if let Some(params) = req.params {
                    if let Ok(parsed) = serde_json::from_value::<CancelledParams>(params) {
                        self.cancelled_requests.insert(parsed.request_id);
                    }
                }
                None
            }
            "tools/list" => Some(self.handle_tools_list(req.id, req.params)),
            "tools/call" => Some(self.handle_tools_call(req.id, req.params)),
            _ => Some(Self::error_response(
                req.id,
                JSONRPC_METHOD_NOT_FOUND,
                "Method not found.",
            )),
        }
    }

    fn handle_initialize(&mut self, id: Option<JsonRpcId>, params: Option<Value>) -> JsonRpcResponse {
        let Some(params) = params else {
            return Self::error_response(id, JSONRPC_INVALID_PARAMS, "Missing initialize params.");
        };
        let parsed: InitializeParams = match serde_json::from_value(params) {
            Ok(p) => p,
            Err(_) => {
                return Self::error_response(
                    id,
                    JSONRPC_INVALID_PARAMS,
                    "Invalid initialize params.",
                );
            }
        };
        if parsed.client_info.name.trim().is_empty()
            || parsed.client_info.version.trim().is_empty()
            || parsed.client_info.name.len() > MAX_SHORT_STRING_BYTES
        {
            return Self::error_response(
                id,
                JSONRPC_INVALID_PARAMS,
                "Invalid clientInfo in initialize params.",
            );
        }
        if !SUPPORTED_MCP_PROTOCOL_VERSIONS.contains(&parsed.protocol_version.as_str()) {
            return Self::error_response(
                id,
                JSONRPC_INVALID_PARAMS,
                "Unsupported MCP protocolVersion.",
            );
        }
        if self.state != LifecycleState::Initialized {
            self.state = LifecycleState::Initializing;
        }
        self.cancelled_requests.clear();
        Self::ok_response(
            id,
            json!({
                "protocolVersion": parsed.protocol_version,
                "capabilities": {
                    "tools": {
                        "listChanged": false
                    }
                },
                "serverInfo": {
                    "name": "fetchx-mcp-server",
                    "version": env!("CARGO_PKG_VERSION")
                }
            }),
        )
    }

    fn handle_tools_list(&self, id: Option<JsonRpcId>, params: Option<Value>) -> JsonRpcResponse {
        if self.state != LifecycleState::Initialized {
            return Self::error_response(
                id,
                JSONRPC_INVALID_REQUEST,
                "MCP server is not initialized.",
            );
        }
        if let Some(params) = params {
            if !params.is_null() && serde_json::from_value::<ToolsListParams>(params).is_err() {
                return Self::error_response(
                    id,
                    JSONRPC_INVALID_PARAMS,
                    "Invalid tools/list params.",
                );
            }
        }
        Self::ok_response(id, json!({ "tools": mcp_tool_definitions() }))
    }

    fn handle_tools_call(&self, id: Option<JsonRpcId>, params: Option<Value>) -> JsonRpcResponse {
        if self.state != LifecycleState::Initialized {
            return Self::error_response(
                id,
                JSONRPC_INVALID_REQUEST,
                "MCP server is not initialized.",
            );
        }
        let Some(params) = params else {
            return Self::error_response(id, JSONRPC_INVALID_PARAMS, "Missing tools/call params.");
        };
        let parsed: ToolsCallParams = match serde_json::from_value(params) {
            Ok(p) => p,
            Err(_) => {
                return Self::error_response(
                    id,
                    JSONRPC_INVALID_PARAMS,
                    "Invalid tools/call params.",
                );
            }
        };

        match validate_tool_call(&parsed.name, parsed.arguments) {
            Ok(normalized_args) => {
                let canonical = canonical_tool_name(&parsed.name).unwrap_or(&parsed.name);
                Self::ok_response(
                    id,
                    json!({
                        "validated": true,
                        "tool": canonical,
                        "arguments": normalized_args,
                    }),
                )
            }
            Err(message) => Self::error_response(id, JSONRPC_INVALID_PARAMS, &message),
        }
    }

    fn ok_response(id: Option<JsonRpcId>, result: Value) -> JsonRpcResponse {
        JsonRpcResponse {
            jsonrpc: "2.0".to_string(),
            id,
            result: Some(result),
            error: None,
        }
    }

    fn error_response(id: Option<JsonRpcId>, code: i64, message: &str) -> JsonRpcResponse {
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
}

pub(crate) fn validate_tool_call(name: &str, arguments: Value) -> Result<Value, String> {
    if name.starts_with("environment.")
        || name.starts_with("environment_")
        || name.starts_with("execution.")
        || name.starts_with("execution_")
        || name.starts_with("system.")
        || name.starts_with("system_")
    {
        return Err(format!("Tool '{name}' is forbidden by security policy."));
    }
    let canonical = canonical_tool_name(name)
        .ok_or_else(|| format!("Unknown or disallowed tool '{name}'."))?;
    check_value_bounds(&arguments, 0)?;

    let normalized = match canonical {
        "ui.get_context" => {
            let parsed: UiGetContextInput = serde_json::from_value(arguments)
                .map_err(|_| "Invalid arguments for ui.get_context.".to_string())?;
            serde_json::to_value(parsed)
        }
        "collections.list" => {
            let parsed: CollectionsListInput = serde_json::from_value(arguments)
                .map_err(|_| "Invalid arguments for collections.list.".to_string())?;
            if let Some(limit) = parsed.limit {
                if limit == 0 || limit > 50 {
                    return Err("collections.list limit must be between 1 and 50.".to_string());
                }
            }
            serde_json::to_value(parsed)
        }
        "requests.search" => {
            let parsed: RequestsSearchInput = serde_json::from_value(arguments)
                .map_err(|_| "Invalid arguments for requests.search.".to_string())?;
            if parsed.query.trim().is_empty() || parsed.query.len() > MAX_SHORT_STRING_BYTES {
                return Err("requests.search query must be 1..=256 bytes.".to_string());
            }
            if let Some(limit) = parsed.limit {
                if limit == 0 || limit > 20 {
                    return Err("requests.search limit must be between 1 and 20.".to_string());
                }
            }
            if let Some(offset) = parsed.offset {
                if offset > 40 {
                    return Err("requests.search offset must be <= 40.".to_string());
                }
            }
            serde_json::to_value(parsed)
        }
        "requests.open" => {
            let parsed: RequestsOpenInput = serde_json::from_value(arguments)
                .map_err(|_| "Invalid arguments for requests.open.".to_string())?;
            validate_non_empty_id(&parsed.request_id, "requestId")?;
            serde_json::to_value(parsed)
        }
        "requests.create_draft" => {
            let parsed: RequestsCreateDraftInput = serde_json::from_value(arguments)
                .map_err(|_| "Invalid arguments for requests.create_draft.".to_string())?;
            validate_non_empty_id(&parsed.name, "name")?;
            validate_non_empty_id(&parsed.method, "method")?;
            if parsed.url.trim().is_empty() {
                return Err("url cannot be empty.".to_string());
            }
            serde_json::to_value(parsed)
        }
        "requests.patch_draft" => {
            let parsed: RequestsPatchDraftInput = serde_json::from_value(arguments)
                .map_err(|_| "Invalid arguments for requests.patch_draft.".to_string())?;
            validate_non_empty_id(&parsed.request_id, "requestId")?;
            serde_json::to_value(parsed)
        }
        "requests.import_curl" => {
            let parsed: RequestsImportCurlInput = serde_json::from_value(arguments)
                .map_err(|_| "Invalid arguments for requests.import_curl.".to_string())?;
            if parsed.curl.trim().is_empty() {
                return Err("curl cannot be empty.".to_string());
            }
            serde_json::to_value(parsed)
        }
        "collections.create" => {
            let parsed: CollectionsCreateInput = serde_json::from_value(arguments)
                .map_err(|_| "Invalid arguments for collections.create.".to_string())?;
            validate_non_empty_id(&parsed.name, "name")?;
            serde_json::to_value(parsed)
        }
        "collections.rename" => {
            let parsed: CollectionsRenameInput = serde_json::from_value(arguments)
                .map_err(|_| "Invalid arguments for collections.rename.".to_string())?;
            validate_non_empty_id(&parsed.collection_id, "collectionId")?;
            validate_non_empty_id(&parsed.name, "name")?;
            serde_json::to_value(parsed)
        }
        "requests.save_to_collection" => {
            let parsed: RequestsSaveToCollectionInput = serde_json::from_value(arguments)
                .map_err(|_| "Invalid arguments for requests.save_to_collection.".to_string())?;
            validate_non_empty_id(&parsed.request_id, "requestId")?;
            validate_non_empty_id(&parsed.collection_id, "collectionId")?;
            serde_json::to_value(parsed)
        }
        "ui.show_request_section" => {
            let parsed: UiShowRequestSectionInput = serde_json::from_value(arguments)
                .map_err(|_| "Invalid arguments for ui.show_request_section.".to_string())?;
            validate_non_empty_id(&parsed.request_id, "requestId")?;
            serde_json::to_value(parsed)
        }
        "ui.show_response" => {
            let parsed: UiShowResponseInput = serde_json::from_value(arguments)
                .map_err(|_| "Invalid arguments for ui.show_response.".to_string())?;
            validate_non_empty_id(&parsed.request_id, "requestId")?;
            serde_json::to_value(parsed)
        }
        "ui.show_logs" => {
            let parsed: UiShowLogsInput = serde_json::from_value(arguments)
                .map_err(|_| "Invalid arguments for ui.show_logs.".to_string())?;
            serde_json::to_value(parsed)
        }
        "ui.show_search" => {
            let parsed: UiShowSearchInput = serde_json::from_value(arguments)
                .map_err(|_| "Invalid arguments for ui.show_search.".to_string())?;
            serde_json::to_value(parsed)
        }
        _ => return Err(format!("Unknown or disallowed tool '{name}'.")),
    };

    normalized.map_err(|_| "Failed to normalize validated tool arguments.".to_string())
}

fn validate_non_empty_id(value: &str, field: &str) -> Result<(), String> {
    let trimmed = value.trim();
    if trimmed.is_empty() || trimmed.len() > MAX_SHORT_STRING_BYTES {
        return Err(format!("{field} must be 1..={MAX_SHORT_STRING_BYTES} bytes."));
    }
    Ok(())
}

pub(crate) fn check_value_bounds(value: &Value, depth: usize) -> Result<(), String> {
    if depth > MAX_JSON_DEPTH {
        return Err(format!("JSON nesting depth exceeded maximum of {MAX_JSON_DEPTH}."));
    }
    match value {
        Value::String(s) => {
            if s.len() > MAX_STRING_BYTES {
                return Err(format!(
                    "String length exceeded maximum of {MAX_STRING_BYTES} bytes."
                ));
            }
        }
        Value::Array(arr) => {
            if arr.len() > MAX_ARRAY_LEN {
                return Err(format!(
                    "Array length exceeded maximum of {MAX_ARRAY_LEN} items."
                ));
            }
            for item in arr {
                check_value_bounds(item, depth + 1)?;
            }
        }
        Value::Object(map) => {
            if map.len() > MAX_ARRAY_LEN {
                return Err(format!(
                    "Object key count exceeded maximum of {MAX_ARRAY_LEN}."
                ));
            }
            for (key, val) in map {
                if key.len() > MAX_SHORT_STRING_BYTES {
                    return Err(format!(
                        "Object key length exceeded maximum of {MAX_SHORT_STRING_BYTES} bytes."
                    ));
                }
                check_value_bounds(val, depth + 1)?;
            }
        }
        _ => {}
    }
    Ok(())
}

fn key_value_array_schema() -> Value {
    json!({
        "type": "array",
        "items": {
            "type": "object",
            "properties": {
                "key": { "type": "string" },
                "value": { "type": "string" },
                "enabled": { "type": "boolean" }
            },
            "required": ["key", "value"],
            "additionalProperties": false
        }
    })
}

pub(crate) fn mcp_tool_definitions() -> Vec<Value> {
    vec![
        json!({
            "name": "ui_get_context",
            "description": "Get safe workspace context (opaque handles, request kind, booleans).",
            "inputSchema": { "type": "object", "properties": {}, "additionalProperties": false }
        }),
        json!({
            "name": "collections_list",
            "description": "List collections using safe opaque handles and aliases.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "cursor": { "type": "string" },
                    "limit": { "type": "integer", "minimum": 1, "maximum": 50 }
                },
                "additionalProperties": false
            }
        }),
        json!({
            "name": "requests_search",
            "description": "Search local requests by metadata.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "query": { "type": "string" },
                    "collectionId": { "type": "string" },
                    "limit": { "type": "integer", "minimum": 1, "maximum": 20 },
                    "offset": { "type": "integer", "minimum": 0, "maximum": 40 }
                },
                "required": ["query"],
                "additionalProperties": false
            }
        }),
        json!({
            "name": "requests_open",
            "description": "Open a request by ID.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "requestId": { "type": "string" },
                    "expectedRevision": { "type": "integer" }
                },
                "required": ["requestId"],
                "additionalProperties": false
            }
        }),
        json!({
            "name": "requests_create_draft",
            "description": "Create a new draft request without executing it.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "name": { "type": "string" },
                    "method": { "type": "string" },
                    "url": { "type": "string" },
                    "collectionId": { "type": "string" },
                    "headers": key_value_array_schema(),
                    "queryParams": key_value_array_schema(),
                    "body": { "type": "string" },
                    "description": { "type": "string" }
                },
                "required": ["name", "method", "url"],
                "additionalProperties": false
            }
        }),
        json!({
            "name": "requests_patch_draft",
            "description": "Patch fields of an existing draft request at expectedRevision.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "requestId": { "type": "string" },
                    "expectedRevision": { "type": "integer" },
                    "name": { "type": "string" },
                    "method": { "type": "string" },
                    "url": { "type": "string" },
                    "headers": key_value_array_schema(),
                    "queryParams": key_value_array_schema(),
                    "body": { "type": "string" },
                    "description": { "type": "string" }
                },
                "required": ["requestId", "expectedRevision"],
                "additionalProperties": false
            }
        }),
        json!({
            "name": "requests_import_curl",
            "description": "Parse supplied cURL command into a draft request.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "curl": { "type": "string" },
                    "collectionId": { "type": "string" },
                    "name": { "type": "string" }
                },
                "required": ["curl"],
                "additionalProperties": false
            }
        }),
        json!({
            "name": "collections_create",
            "description": "Create a new collection.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "name": { "type": "string" },
                    "description": { "type": "string" },
                    "parentCollectionId": { "type": "string" }
                },
                "required": ["name"],
                "additionalProperties": false
            }
        }),
        json!({
            "name": "collections_rename",
            "description": "Rename an existing collection by handle, ID, or current name.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "collectionId": { "type": "string" },
                    "name": { "type": "string" },
                    "expectedRevision": { "type": "integer" }
                },
                "required": ["collectionId", "name"],
                "additionalProperties": false
            }
        }),
        json!({
            "name": "requests_save_to_collection",
            "description": "Save a draft request to a collection.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "requestId": { "type": "string" },
                    "collectionId": { "type": "string" },
                    "expectedRevision": { "type": "integer" }
                },
                "required": ["requestId", "collectionId", "expectedRevision"],
                "additionalProperties": false
            }
        }),
        json!({
            "name": "ui_show_request_section",
            "description": "Navigate UI to a request section.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "requestId": { "type": "string" },
                    "section": { "type": "string", "enum": ["params", "headers", "auth", "body", "settings"] }
                },
                "required": ["requestId", "section"],
                "additionalProperties": false
            }
        }),
        json!({
            "name": "ui_show_response",
            "description": "Show existing response view for a request.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "requestId": { "type": "string" },
                    "mode": { "type": "string", "enum": ["pretty", "raw", "headers"] }
                },
                "required": ["requestId"],
                "additionalProperties": false
            }
        }),
        json!({
            "name": "ui_show_logs",
            "description": "Show existing request logs.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "requestId": { "type": "string" }
                },
                "additionalProperties": false
            }
        }),
        json!({
            "name": "ui_show_search",
            "description": "Show workspace search UI.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "query": { "type": "string" }
                },
                "additionalProperties": false
            }
        }),
    ]
}

pub(crate) fn openai_tool_definitions() -> Vec<Value> {
    mcp_tool_definitions()
        .into_iter()
        .map(|tool| {
            json!({
                "type": "function",
                "function": {
                    "name": tool["name"],
                    "description": tool["description"],
                    "parameters": tool["inputSchema"]
                }
            })
        })
        .collect()
}
