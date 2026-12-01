use super::client::{
    build_header_map, execute_request, is_loopback_url, map_response_headers, validate_method,
    validate_url,
};
use super::types::{NativeHttpRequest, NativeHttpResponse};
use reqwest::header::{HeaderMap, HeaderName, HeaderValue};
use std::collections::HashMap;
use std::io::{Read, Write};
use std::net::TcpListener;
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc,
};
use std::thread;

#[test]
fn accepts_valid_http_and_https_urls() {
    assert!(validate_url("http://localhost:3000/api").is_ok());
    assert!(validate_url("https://api.pilauncher.org/v1/public/servers/community").is_ok());
    assert!(validate_url("   https://example.com/test   ").is_ok());
}

#[test]
fn rejects_empty_or_non_http_urls() {
    assert_eq!(validate_url(""), Err("URL cannot be empty.".to_string()));
    assert_eq!(validate_url("   "), Err("URL cannot be empty.".to_string()));
    assert_eq!(
        validate_url("ftp://example.com"),
        Err("URL must start with http:// or https://.".to_string())
    );
    assert_eq!(
        validate_url("localhost:3000"),
        Err("URL must start with http:// or https://.".to_string())
    );
}

#[test]
fn validates_http_methods() {
    assert_eq!(validate_method("GET").unwrap(), reqwest::Method::GET);
    assert_eq!(validate_method("post").unwrap(), reqwest::Method::POST);
    assert_eq!(validate_method("DELETE").unwrap(), reqwest::Method::DELETE);
    assert!(validate_method("INVALID METHOD WITH SPACES").is_err());
}

#[test]
fn builds_header_map_from_hash_map() {
    let mut headers = HashMap::new();
    headers.insert("Content-Type".to_string(), "application/json".to_string());
    headers.insert("Authorization".to_string(), "Bearer secret".to_string());

    let header_map = build_header_map(&headers);
    assert_eq!(
        header_map.get("content-type").unwrap(),
        &HeaderValue::from_static("application/json")
    );
    assert_eq!(
        header_map.get("authorization").unwrap(),
        &HeaderValue::from_static("Bearer secret")
    );
}

#[test]
fn maps_response_headers_to_lowercase_keys() {
    let mut header_map = HeaderMap::new();
    header_map.insert(
        HeaderName::from_static("content-type"),
        HeaderValue::from_static("application/json; charset=utf-8"),
    );
    header_map.insert(
        HeaderName::from_static("x-custom-header"),
        HeaderValue::from_static("custom-value"),
    );

    let mapped = map_response_headers(&header_map);
    assert_eq!(
        mapped.get("content-type").unwrap(),
        "application/json; charset=utf-8"
    );
    assert_eq!(mapped.get("x-custom-header").unwrap(), "custom-value");
}

#[test]
fn deserializes_native_http_request_with_defaults() {
    let json_data = r#"{"url":"https://example.com"}"#;
    let request: NativeHttpRequest = serde_json::from_str(json_data).unwrap();

    assert_eq!(request.url, "https://example.com");
    assert_eq!(request.method, "GET");
    assert!(request.headers.is_empty());
    assert!(request.body.is_none());
}

#[test]
fn serializes_native_http_response_in_camel_case() {
    let mut headers = HashMap::new();
    headers.insert("content-type".to_string(), "application/json".to_string());

    let response = NativeHttpResponse {
        status: 200,
        status_text: "OK".to_string(),
        headers,
        body: r#"{"status":"ok"}"#.to_string(),
    };

    let serialized = serde_json::to_string(&response).unwrap();
    assert!(serialized.contains(r#""statusText":"OK""#));
    assert!(serialized.contains(r#""status":200"#));
}

#[test]
fn deserializes_allow_redirects_flag_in_camel_case() {
    let default_req: NativeHttpRequest =
        serde_json::from_str(r#"{"url":"https://example.com"}"#).unwrap();
    assert_eq!(default_req.allow_redirects, None);

    let no_redirect_req: NativeHttpRequest =
        serde_json::from_str(r#"{"url":"https://example.com","allowRedirects":false}"#).unwrap();
    assert_eq!(no_redirect_req.allow_redirects, Some(false));
}

#[test]
fn returns_3xx_with_location_without_forwarding_credentials_when_allow_redirects_is_false() {
    let redirect_target_hit = Arc::new(AtomicBool::new(false));
    let target_hit_clone = Arc::clone(&redirect_target_hit);

    let target_listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let target_addr = target_listener.local_addr().unwrap();
    thread::spawn(move || {
        if let Ok((mut stream, _)) = target_listener.accept() {
            target_hit_clone.store(true, Ordering::SeqCst);
            let mut buf = [0u8; 1024];
            let _ = stream.read(&mut buf);
            let _ = stream.write_all(
                b"HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: close\r\n\r\nok",
            );
        }
    });

    let redirect_listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let redirect_addr = redirect_listener.local_addr().unwrap();
    let location = format!("http://{target_addr}/steal-token");
    let location_clone = location.clone();
    thread::spawn(move || {
        if let Ok((mut stream, _)) = redirect_listener.accept() {
            let mut buf = [0u8; 1024];
            let _ = stream.read(&mut buf);
            let response = format!(
                "HTTP/1.1 302 Found\r\nLocation: {location_clone}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
            );
            let _ = stream.write_all(response.as_bytes());
        }
    });

    let mut headers = HashMap::new();
    headers.insert(
        "Authorization".to_string(),
        "Bearer canary-secret-token".to_string(),
    );

    let response = tauri::async_runtime::block_on(execute_request(NativeHttpRequest {
        url: format!("http://{redirect_addr}/start"),
        method: "GET".to_string(),
        headers,
        body: None,
        allow_redirects: Some(false),
    }))
    .expect("302 response should be returned directly when allowRedirects is false");

    assert_eq!(response.status, 302);
    assert_eq!(
        response.headers.get("location").map(String::as_str),
        Some(location.as_str())
    );
    assert!(
        !redirect_target_hit.load(Ordering::SeqCst),
        "redirect target must never be contacted when allowRedirects is false"
    );
}

#[test]
fn is_loopback_url_enforces_host_boundaries() {
    assert!(is_loopback_url("http://localhost"));
    assert!(is_loopback_url("http://localhost:3000/api"));
    assert!(is_loopback_url("http://localhost/api"));
    assert!(is_loopback_url("http://127.0.0.1"));
    assert!(is_loopback_url("http://127.0.0.1:8080/health"));
    assert!(is_loopback_url("http://127.0.0.1/health"));
    assert!(is_loopback_url("http://[::1]"));
    assert!(is_loopback_url("http://[::1]:8080/health"));
    assert!(is_loopback_url("http://[::1]/health"));

    assert!(!is_loopback_url("http://localhost.example.com"));
    assert!(!is_loopback_url("http://localhost.example.com:8080/api"));
    assert!(!is_loopback_url("http://127.0.0.1.example.com"));
    assert!(!is_loopback_url("http://[::1].example.com"));
    assert!(!is_loopback_url("https://localhost:3000"));
}
