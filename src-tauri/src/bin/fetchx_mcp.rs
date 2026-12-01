use serde::Deserialize;
use serde_json::{json, Value};
use std::env;
use std::fs;
use std::io::{self, BufRead, Read, Write};
use std::net::TcpStream;
use std::path::PathBuf;
use std::time::Duration;

const CONNECT_TIMEOUT: Duration = Duration::from_secs(5);
const READ_TIMEOUT: Duration = Duration::from_secs(35);

#[derive(Debug, Deserialize)]
struct BridgeConfigFile {
    url: String,
    token: String,
}

#[derive(Debug, PartialEq, Eq)]
struct BridgeTarget {
    host_header: String,
    connect_addr: String,
    path: String,
    token: String,
}

fn main() {
    let args: Vec<String> = env::args().skip(1).collect();
    let (cli_url, cli_token) = parse_cli_args(&args);

    let stdin = io::stdin();
    let stdout = io::stdout();
    let mut out = io::BufWriter::new(stdout.lock());

    for line_result in stdin.lock().lines() {
        let line = match line_result {
            Ok(l) => l,
            Err(_) => break,
        };
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }

        let target = match resolve_target(cli_url.as_deref(), cli_token.as_deref()) {
            Ok(t) => t,
            Err(err) => {
                if let Some(err_line) = format_jsonrpc_error_for_line(trimmed, &err) {
                    let _ = writeln!(out, "{err_line}");
                    let _ = out.flush();
                }
                continue;
            }
        };

        if let Some(response_line) = forward_jsonrpc_line(&target, trimmed) {
            let _ = writeln!(out, "{response_line}");
            let _ = out.flush();
        }
    }
}

fn parse_cli_args(args: &[String]) -> (Option<String>, Option<String>) {
    let mut url = None;
    let mut token = None;
    let mut i = 0;
    while i < args.len() {
        match args[i].as_str() {
            "--url" => {
                if i + 1 < args.len() {
                    url = Some(args[i + 1].clone());
                    i += 2;
                    continue;
                }
            }
            "--token" => {
                if i + 1 < args.len() {
                    token = Some(args[i + 1].clone());
                    i += 2;
                    continue;
                }
            }
            arg if arg.starts_with("--url=") => {
                url = Some(arg.trim_start_matches("--url=").to_string());
            }
            arg if arg.starts_with("--token=") => {
                token = Some(arg.trim_start_matches("--token=").to_string());
            }
            _ => {}
        }
        i += 1;
    }
    (url, token)
}

fn default_config_path() -> Option<PathBuf> {
    let home = env::var_os("HOME").or_else(|| env::var_os("USERPROFILE"))?;
    Some(PathBuf::from(home).join(".fetchx").join("mcp-bridge.json"))
}

fn resolve_target(
    cli_url: Option<&str>,
    cli_token: Option<&str>,
) -> Result<BridgeTarget, String> {
    let (url, token) = match (cli_url, cli_token) {
        (Some(u), Some(t)) => (u.to_string(), t.to_string()),
        _ => {
            let path = default_config_path()
                .ok_or_else(|| "Unable to determine home directory for mcp-bridge.json.".to_string())?;
            let raw = fs::read_to_string(&path).map_err(|_| {
                "Fetchx External MCP bridge is not running (missing ~/.fetchx/mcp-bridge.json)."
                    .to_string()
            })?;
            let cfg: BridgeConfigFile = serde_json::from_str(&raw)
                .map_err(|_| "Invalid ~/.fetchx/mcp-bridge.json discovery file.".to_string())?;
            (
                cli_url.map(str::to_string).unwrap_or(cfg.url),
                cli_token.map(str::to_string).unwrap_or(cfg.token),
            )
        }
    };

    parse_http_url(&url, &token)
}

fn parse_http_url(url: &str, token: &str) -> Result<BridgeTarget, String> {
    let rest = url
        .strip_prefix("http://")
        .ok_or_else(|| "External MCP bridge URL must use http://.".to_string())?;
    let (authority, path) = match rest.split_once('/') {
        Some((auth, p)) => (auth, format!("/{p}")),
        None => (rest, "/mcp".to_string()),
    };
    let (host, port_str) = authority
        .split_once(':')
        .ok_or_else(|| "External MCP bridge URL must include an explicit port.".to_string())?;
    if host != "127.0.0.1" && !host.eq_ignore_ascii_case("localhost") {
        return Err("External MCP bridge URL must target loopback (127.0.0.1 or localhost).".to_string());
    }
    let port: u16 = port_str
        .parse()
        .map_err(|_| "Invalid port in External MCP bridge URL.".to_string())?;

    Ok(BridgeTarget {
        host_header: format!("{host}:{port}"),
        connect_addr: format!("127.0.0.1:{port}"),
        path,
        token: token.to_string(),
    })
}

fn forward_jsonrpc_line(target: &BridgeTarget, line: &str) -> Option<String> {
    let addr = match target.connect_addr.parse() {
        Ok(a) => a,
        Err(_) => return format_jsonrpc_error_for_line(line, "Invalid bridge socket address."),
    };

    let mut stream = match TcpStream::connect_timeout(&addr, CONNECT_TIMEOUT) {
        Ok(s) => s,
        Err(_) => {
            return format_jsonrpc_error_for_line(
                line,
                "Could not connect to Fetchx External MCP bridge.",
            );
        }
    };
    let _ = stream.set_read_timeout(Some(READ_TIMEOUT));
    let _ = stream.set_write_timeout(Some(CONNECT_TIMEOUT));

    let body = line.as_bytes();
    let request = format!(
        "POST {} HTTP/1.1\r\nHost: {}\r\nAuthorization: Bearer {}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
        target.path,
        target.host_header,
        target.token,
        body.len()
    );

    if stream.write_all(request.as_bytes()).is_err()
        || stream.write_all(body).is_err()
        || stream.flush().is_err()
    {
        return format_jsonrpc_error_for_line(
            line,
            "Failed to send request to Fetchx External MCP bridge.",
        );
    }

    let mut raw_response = Vec::new();
    if stream.read_to_end(&mut raw_response).is_err() {
        return format_jsonrpc_error_for_line(
            line,
            "Failed to read response from Fetchx External MCP bridge.",
        );
    }

    let Some(header_end) = raw_response.windows(4).position(|w| w == b"\r\n\r\n") else {
        return format_jsonrpc_error_for_line(
            line,
            "Malformed HTTP response from Fetchx External MCP bridge.",
        );
    };

    let head = String::from_utf8_lossy(&raw_response[..header_end]);
    let status_code = head
        .lines()
        .next()
        .and_then(|status_line| status_line.split_whitespace().nth(1))
        .and_then(|code| code.parse::<u16>().ok())
        .unwrap_or(500);
    let resp_body = &raw_response[header_end + 4..];

    if (status_code == 202 || status_code == 204) && resp_body.is_empty() {
        return None;
    }

    if status_code == 200 {
        let text = String::from_utf8_lossy(resp_body).trim().to_string();
        if text.is_empty() {
            return None;
        }
        return Some(text);
    }

    let msg = match status_code {
        401 => "Unauthorized: External MCP bridge token was rejected or rotated.",
        403 => "Forbidden: External MCP bridge rejected request headers.",
        413 => "Payload Too Large: JSON-RPC request exceeded 256 KiB cap.",
        503 => "Service Unavailable: External MCP bridge is disabled.",
        _ => "External MCP bridge returned an unexpected HTTP status.",
    };
    format_jsonrpc_error_for_line(line, msg)
}

fn format_jsonrpc_error_for_line(line: &str, message: &str) -> Option<String> {
    let parsed: Value = serde_json::from_str(line).ok()?;
    let id = parsed.get("id").cloned();
    if id.is_none() {
        // Notification without id: do not emit error response on stdout
        return None;
    }
    let resp = json!({
        "jsonrpc": "2.0",
        "id": id,
        "error": {
            "code": -32603,
            "message": message
        }
    });
    serde_json::to_string(&resp).ok()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::net::TcpListener;
    use std::thread;

    #[test]
    fn parses_cli_flags() {
        let args = vec![
            "--url".to_string(),
            "http://127.0.0.1:45555/mcp".to_string(),
            "--token".to_string(),
            "secret-token".to_string(),
        ];
        let (url, token) = parse_cli_args(&args);
        assert_eq!(url.as_deref(), Some("http://127.0.0.1:45555/mcp"));
        assert_eq!(token.as_deref(), Some("secret-token"));
    }

    #[test]
    fn forwards_request_and_skips_204_notification() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        thread::spawn(move || {
            for idx in 0..2 {
                let (mut stream, _) = listener.accept().unwrap();
                let mut buf = [0u8; 4096];
                let _ = stream.read(&mut buf);
                if idx == 0 {
                    let body = r#"{"jsonrpc":"2.0","id":1,"result":{"ok":true}}"#;
                    let resp = format!(
                        "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                        body.len(),
                        body
                    );
                    let _ = stream.write_all(resp.as_bytes());
                } else {
                    let resp = "HTTP/1.1 204 No Content\r\nContent-Length: 0\r\nConnection: close\r\n\r\n";
                    let _ = stream.write_all(resp.as_bytes());
                }
            }
        });

        let target = parse_http_url(&format!("http://127.0.0.1:{port}/mcp"), "tok").unwrap();
        let req_resp = forward_jsonrpc_line(
            &target,
            r#"{"jsonrpc":"2.0","id":1,"method":"tools/list"}"#,
        );
        assert_eq!(
            req_resp.as_deref(),
            Some(r#"{"jsonrpc":"2.0","id":1,"result":{"ok":true}}"#)
        );

        let notif_resp = forward_jsonrpc_line(
            &target,
            r#"{"jsonrpc":"2.0","method":"notifications/initialized"}"#,
        );
        assert!(notif_resp.is_none());
    }

    #[test]
    fn emits_jsonrpc_error_without_leaking_token_when_unreachable() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        drop(listener);

        let secret = "super-secret-canary-token-123";
        let target = parse_http_url(&format!("http://127.0.0.1:{port}/mcp"), secret).unwrap();
        let resp = forward_jsonrpc_line(
            &target,
            r#"{"jsonrpc":"2.0","id":9,"method":"tools/list"}"#,
        )
        .expect("request with id should produce JSON-RPC error");

        assert!(!resp.contains(secret));
        let parsed: Value = serde_json::from_str(&resp).unwrap();
        assert_eq!(parsed["id"], 9);
        assert_eq!(parsed["error"]["code"], -32603);
    }
}
