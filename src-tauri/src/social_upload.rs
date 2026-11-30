//! Big request bodies for the Social view's uploads (videos, picture batches).
//!
//! tauri-plugin-http's fetch turns a request body into a JSON array of
//! numbers before it crosses into Rust, which is fine for a form and hopeless
//! for a 200 MB video. This command takes the bytes as Tauri's raw IPC body
//! instead, and the URL, method and headers in IPC headers, then makes the
//! request with the plugin's own reqwest. It answers with the status, the
//! headers and the body as text, which is all an upload endpoint sends back.
//!
//! Only https, only the editor windows, and no more than the plugin's scope
//! already allows (any https host), so nothing new can be reached from here.

use std::time::Duration;

use serde::Serialize;
use tauri::ipc::{InvokeBody, Request};
use tauri_plugin_http::reqwest;

#[derive(Serialize)]
pub struct UploadAnswer {
    status: u16,
    headers: Vec<(String, String)>,
    body: String,
}

fn percent_decode(value: &str) -> String {
    let bytes = value.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            let pair = std::str::from_utf8(&bytes[i + 1..i + 3]).ok();
            if let Some(byte) = pair.and_then(|hex| u8::from_str_radix(hex, 16).ok()) {
                out.push(byte);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn header<'a>(request: &'a Request<'_>, name: &str) -> Result<&'a str, String> {
    request
        .headers()
        .get(name)
        .and_then(|value| value.to_str().ok())
        .ok_or_else(|| format!("the upload is missing {name}"))
}

/// The parts of an upload request, checked before anything goes out.
fn read_request(request: &Request<'_>) -> Result<(reqwest::Method, reqwest::Url, Vec<(String, String)>), String> {
    let url = reqwest::Url::parse(&percent_decode(header(request, "x-osg-url")?)).map_err(|_| "the upload address isn't valid".to_string())?;
    if url.scheme() != "https" {
        return Err("uploads only go to https addresses".to_string());
    }
    let method = reqwest::Method::from_bytes(header(request, "x-osg-method")?.as_bytes()).map_err(|_| "the upload method isn't valid".to_string())?;
    let headers: Vec<(String, String)> = serde_json::from_str(&percent_decode(header(request, "x-osg-headers")?)).map_err(|_| "the upload headers aren't valid".to_string())?;
    Ok((method, url, headers))
}

#[tauri::command]
pub async fn abs_social_upload(window: tauri::Window, request: Request<'_>) -> Result<UploadAnswer, String> {
    let label = window.label();
    if label != "main" && !label.starts_with("editor-") {
        return Err("uploads only run from an editor window".to_string());
    }
    let (method, url, headers) = read_request(&request)?;
    let body = match request.body() {
        InvokeBody::Raw(bytes) => bytes.clone(),
        InvokeBody::Json(_) => return Err("the upload came without its bytes".to_string()),
    };
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(30 * 60))
        .build()
        .map_err(|e| format!("the upload couldn't start: {e}"))?;
    let mut outgoing = client.request(method, url).body(body);
    for (name, value) in headers {
        // The client sets these from the body itself.
        if name.eq_ignore_ascii_case("content-length") || name.eq_ignore_ascii_case("host") {
            continue;
        }
        outgoing = outgoing.header(name, value);
    }
    let response = outgoing.send().await.map_err(|e| {
        if e.is_timeout() {
            "the upload took too long".to_string()
        } else {
            format!("the upload couldn't reach the network: {e}")
        }
    })?;
    let status = response.status().as_u16();
    let headers = response
        .headers()
        .iter()
        .filter_map(|(name, value)| value.to_str().ok().map(|value| (name.to_string(), value.to_string())))
        .collect();
    let body = response.text().await.unwrap_or_default();
    Ok(UploadAnswer { status, headers, body })
}

#[cfg(test)]
mod tests {
    use super::percent_decode;

    #[test]
    fn percent_decoding_reads_what_the_page_encodes() {
        assert_eq!(percent_decode("https%3A%2F%2Fexample.com%2Fa%3Fb%3D1"), "https://example.com/a?b=1");
        assert_eq!(percent_decode("%5B%5B%22a%22%2C%22%C3%A9%22%5D%5D"), "[[\"a\",\"é\"]]");
        assert_eq!(percent_decode("100%"), "100%");
        assert_eq!(percent_decode("%zz"), "%zz");
    }
}
