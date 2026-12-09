// Copyright 2019-2023 Tauri Programme within The Commons Conservancy
// SPDX-License-Identifier: Apache-2.0
// SPDX-License-Identifier: MIT

use std::{future::Future, pin::Pin, str::FromStr, sync::Arc, time::Duration};

use http::{header, HeaderMap, HeaderName, HeaderValue, Method, StatusCode};
use reqwest::{redirect::Policy, NoProxy};
use serde::{Deserialize, Serialize};
use tauri::{
    async_runtime::Mutex,
    command,
    ipc::{CommandScope, GlobalScope},
    Manager, ResourceId, ResourceTable, Runtime, State, Webview,
};
use tokio::sync::{
    oneshot::{channel, Receiver, Sender},
    watch,
};

use crate::{
    scope::{Entry, Scope},
    Error, Http, Result,
};

const HTTP_USER_AGENT: &str = concat!(env!("CARGO_PKG_NAME"), "/", env!("CARGO_PKG_VERSION"),);

// Patched for Open Screenshot Generator (see README.md): closing a response
// ends a body read that is waiting for the server, and the connection goes
// with it, as in tauri-plugin-http 2.10.0. In 2.5.9 a waiting read held the
// response, so after Stop the connection stayed open until the server sent
// more or closed it.
struct ReqwestResponse {
    response: Mutex<Option<reqwest::Response>>,
    cancel_tx: watch::Sender<bool>,
}

impl ReqwestResponse {
    fn new(response: reqwest::Response) -> Self {
        let (cancel_tx, _) = watch::channel(false);
        Self {
            response: Mutex::new(Some(response)),
            cancel_tx,
        }
    }

    fn cancel(&self) {
        self.cancel_tx.send_replace(true);
        // A waiting read holds the lock and lets the response go when it sees
        // the cancel. With no read out, it goes now.
        if let Ok(mut response) = self.response.try_lock() {
            response.take();
        }
    }

    /// The body's next chunk, or None at its end. A cancel ends a read that waits.
    async fn read_chunk(&self) -> Result<Option<Vec<u8>>> {
        let mut cancel_rx = self.cancel_tx.subscribe();
        let mut response = self.response.lock().await;
        // The cancel may have come before the subscription or while the lock was held.
        if *cancel_rx.borrow() {
            response.take();
            return Err(Error::RequestCanceled);
        }
        let Some(body) = response.as_mut() else {
            return Err(Error::RequestCanceled);
        };
        let result = tokio::select! {
            biased;
            _ = cancel_rx.changed() => Err(Error::RequestCanceled),
            chunk = body.chunk() => chunk.map_err(Error::from),
        };
        match result {
            Ok(Some(chunk)) => Ok(Some(chunk.to_vec())),
            other => {
                response.take();
                other.map(|_| None)
            }
        }
    }
}

impl tauri::Resource for ReqwestResponse {
    fn close(self: Arc<Self>) {
        self.cancel();
    }
}

type CancelableResponseResult = Result<reqwest::Response>;
type CancelableResponseFuture =
    Pin<Box<dyn Future<Output = CancelableResponseResult> + Send + Sync>>;

struct FetchRequest {
    fut: Mutex<CancelableResponseFuture>,
    abort_tx_rid: ResourceId,
    abort_rx_rid: ResourceId,
}
impl tauri::Resource for FetchRequest {}

struct AbortSender(Sender<()>);
impl tauri::Resource for AbortRecveiver {}

impl AbortSender {
    fn abort(self) {
        let _ = self.0.send(());
    }
}

struct AbortRecveiver(Receiver<()>);
impl tauri::Resource for AbortSender {}

trait AddRequest {
    fn add_request(&mut self, fut: CancelableResponseFuture) -> ResourceId;
}

impl AddRequest for ResourceTable {
    fn add_request(&mut self, fut: CancelableResponseFuture) -> ResourceId {
        let (tx, rx) = channel::<()>();
        let (tx, rx) = (AbortSender(tx), AbortRecveiver(rx));
        let req = FetchRequest {
            fut: Mutex::new(fut),
            abort_tx_rid: self.add(tx),
            abort_rx_rid: self.add(rx),
        };
        self.add(req)
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FetchResponse {
    status: u16,
    status_text: String,
    headers: Vec<(String, String)>,
    url: String,
    rid: ResourceId,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
#[allow(dead_code)] //feature flags shoudln't affect api
pub struct DangerousSettings {
    accept_invalid_certs: bool,
    accept_invalid_hostnames: bool,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ClientConfig {
    method: String,
    url: url::Url,
    headers: Vec<(String, String)>,
    data: Option<Vec<u8>>,
    connect_timeout: Option<u64>,
    max_redirections: Option<usize>,
    proxy: Option<Proxy>,
    danger: Option<DangerousSettings>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Proxy {
    all: Option<UrlOrConfig>,
    http: Option<UrlOrConfig>,
    https: Option<UrlOrConfig>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
#[serde(untagged)]
pub enum UrlOrConfig {
    Url(String),
    Config(ProxyConfig),
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProxyConfig {
    url: String,
    basic_auth: Option<BasicAuth>,
    no_proxy: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct BasicAuth {
    username: String,
    password: String,
}

#[inline]
fn proxy_creator(
    url_or_config: UrlOrConfig,
    proxy_fn: fn(String) -> reqwest::Result<reqwest::Proxy>,
) -> reqwest::Result<reqwest::Proxy> {
    match url_or_config {
        UrlOrConfig::Url(url) => Ok(proxy_fn(url)?),
        UrlOrConfig::Config(ProxyConfig {
            url,
            basic_auth,
            no_proxy,
        }) => {
            let mut proxy = proxy_fn(url)?;
            if let Some(basic_auth) = basic_auth {
                proxy = proxy.basic_auth(&basic_auth.username, &basic_auth.password);
            }
            if let Some(no_proxy) = no_proxy {
                proxy = proxy.no_proxy(NoProxy::from_string(&no_proxy));
            }
            Ok(proxy)
        }
    }
}

fn attach_proxy(
    proxy: Proxy,
    mut builder: reqwest::ClientBuilder,
) -> crate::Result<reqwest::ClientBuilder> {
    let Proxy { all, http, https } = proxy;

    if let Some(all) = all {
        let proxy = proxy_creator(all, reqwest::Proxy::all)?;
        builder = builder.proxy(proxy);
    }

    if let Some(http) = http {
        let proxy = proxy_creator(http, reqwest::Proxy::http)?;
        builder = builder.proxy(proxy);
    }

    if let Some(https) = https {
        let proxy = proxy_creator(https, reqwest::Proxy::https)?;
        builder = builder.proxy(proxy);
    }

    Ok(builder)
}

#[command]
pub async fn fetch<R: Runtime>(
    webview: Webview<R>,
    state: State<'_, Http>,
    client_config: ClientConfig,
    command_scope: CommandScope<Entry>,
    global_scope: GlobalScope<Entry>,
) -> crate::Result<ResourceId> {
    let ClientConfig {
        method,
        url,
        headers: headers_raw,
        data,
        connect_timeout,
        max_redirections,
        proxy,
        danger,
    } = client_config;

    let scheme = url.scheme();
    let method = Method::from_bytes(method.as_bytes())?;

    let mut headers = HeaderMap::new();
    for (h, v) in headers_raw {
        let name = HeaderName::from_str(&h)?;
        #[cfg(not(feature = "unsafe-headers"))]
        if is_unsafe_header(&name) {
            #[cfg(debug_assertions)]
            {
                eprintln!("[\x1b[33mWARNING\x1b[0m] Skipping {name} header as it is a forbidden header per fetch spec https://fetch.spec.whatwg.org/#terminology-headers");
                eprintln!("[\x1b[33mWARNING\x1b[0m] if keeping the header is a desired behavior, you can enable `unsafe-headers` feature flag in your Cargo.toml");
            }
            continue;
        }

        headers.append(name, HeaderValue::from_str(&v)?);
    }

    match scheme {
        "http" | "https" => {
            if Scope::new(
                command_scope
                    .allows()
                    .iter()
                    .chain(global_scope.allows())
                    .collect(),
                command_scope
                    .denies()
                    .iter()
                    .chain(global_scope.denies())
                    .collect(),
            )
            .is_allowed(&url)
            {
                let mut builder = reqwest::ClientBuilder::new();

                if let Some(danger_config) = danger {
                    #[cfg(not(feature = "dangerous-settings"))]
                    {
                        #[cfg(debug_assertions)]
                        {
                            eprintln!("[\x1b[33mWARNING\x1b[0m] using dangerous settings requires `dangerous-settings` feature flag in your Cargo.toml");
                        }
                        let _ = danger_config;
                        return Err(Error::DangerousSettings);
                    }
                    #[cfg(feature = "dangerous-settings")]
                    {
                        builder = builder
                            .danger_accept_invalid_certs(danger_config.accept_invalid_certs)
                            .danger_accept_invalid_hostnames(danger_config.accept_invalid_hostnames)
                    }
                }

                if let Some(timeout) = connect_timeout {
                    builder = builder.connect_timeout(Duration::from_millis(timeout));
                }

                if let Some(max_redirections) = max_redirections {
                    builder = builder.redirect(if max_redirections == 0 {
                        Policy::none()
                    } else {
                        Policy::limited(max_redirections)
                    });
                }

                if let Some(proxy_config) = proxy {
                    builder = attach_proxy(proxy_config, builder)?;
                }

                #[cfg(feature = "cookies")]
                {
                    builder = builder.cookie_provider(state.cookies_jar.clone());
                }

                let mut request = builder.build()?.request(method.clone(), url);

                // POST and PUT requests should always have a 0 length content-length,
                // if there is no body. https://fetch.spec.whatwg.org/#http-network-or-cache-fetch
                if data.is_none() && matches!(method, Method::POST | Method::PUT) {
                    headers.append(header::CONTENT_LENGTH, HeaderValue::from_str("0")?);
                }

                if headers.contains_key(header::RANGE) {
                    // https://fetch.spec.whatwg.org/#http-network-or-cache-fetch step 18
                    // If httpRequest's header list contains `Range`, then append (`Accept-Encoding`, `identity`)
                    headers.append(header::ACCEPT_ENCODING, HeaderValue::from_str("identity")?);
                }

                if !headers.contains_key(header::USER_AGENT) {
                    headers.append(header::USER_AGENT, HeaderValue::from_str(HTTP_USER_AGENT)?);
                }

                // ensure we have an Origin header set
                if cfg!(not(feature = "unsafe-headers")) || !headers.contains_key(header::ORIGIN) {
                    if let Ok(url) = webview.url() {
                        // The url crate returns OpaqueOrigin for tauri://localhost which serializes to "null"
                        let origin = if url.scheme() == "tauri" {
                            "tauri://localhost".to_string()
                        } else {
                            url.origin().ascii_serialization()
                        };
                        headers.append(header::ORIGIN, HeaderValue::from_str(&origin)?);
                    }
                }

                // In case empty origin is passed, remove it. Some services do not like Origin header
                // so this way we can remove it in explicit way. The default behaviour is still to set it
                if cfg!(feature = "unsafe-headers")
                    && headers.get(header::ORIGIN) == Some(&HeaderValue::from_static(""))
                {
                    headers.remove(header::ORIGIN);
                };

                if let Some(data) = data {
                    request = request.body(data);
                }

                request = request.headers(headers);

                #[cfg(feature = "tracing")]
                tracing::trace!("{:?}", request);

                let fut = async move { request.send().await.map_err(Into::into) };

                let mut resources_table = webview.resources_table();
                let rid = resources_table.add_request(Box::pin(fut));

                Ok(rid)
            } else {
                Err(Error::UrlNotAllowed(url))
            }
        }
        "data" => {
            let data_url =
                data_url::DataUrl::process(url.as_str()).map_err(|_| Error::DataUrlError)?;
            let (body, _) = data_url
                .decode_to_vec()
                .map_err(|_| Error::DataUrlDecodeError)?;

            let response = http::Response::builder()
                .status(StatusCode::OK)
                .header(header::CONTENT_TYPE, data_url.mime_type().to_string())
                .body(reqwest::Body::from(body))?;

            #[cfg(feature = "tracing")]
            tracing::trace!("{:?}", response);

            let fut = async move { Ok(reqwest::Response::from(response)) };
            let mut resources_table = webview.resources_table();
            let rid = resources_table.add_request(Box::pin(fut));
            Ok(rid)
        }
        _ => Err(Error::SchemeNotSupport(scheme.to_string())),
    }
}

// Patched (see README.md): a request is let go once it is done. 2.5.9 kept
// every request and its abort sender in the table until the window closed,
// and a request cancelled before it was sent kept its abort receiver too.
// Cancelling a request that is done or gone is no error: 2.5.9's JavaScript
// cancels on Stop whenever it comes, in a promise nothing catches.

/// Cancels a request: fetch_send waiting for its answer gets the abort, and a
/// request never sent goes, with its receiver. One done or gone is left alone.
fn cancel_request(resources_table: &mut ResourceTable, rid: ResourceId) {
    let Ok(req) = resources_table.get::<FetchRequest>(rid) else {
        return;
    };
    if let Ok(abort_tx) = resources_table.take::<AbortSender>(req.abort_tx_rid) {
        if let Some(abort_tx) = Arc::into_inner(abort_tx) {
            abort_tx.abort();
        }
    }
    // Still holding its receiver, the request was never sent (fetch_send
    // takes the receiver first, under the table's lock), and nothing will
    // send it now.
    if resources_table.close(req.abort_rx_rid).is_ok() {
        let _ = resources_table.close(rid);
    }
}

/// A request that is done, answered or failed: it goes, with its abort sender.
fn let_go_of_request(resources_table: &mut ResourceTable, rid: ResourceId, abort_tx_rid: ResourceId) {
    let _ = resources_table.close(rid);
    let _ = resources_table.close(abort_tx_rid);
}

#[command]
pub fn fetch_cancel<R: Runtime>(webview: Webview<R>, rid: ResourceId) -> crate::Result<()> {
    cancel_request(&mut webview.resources_table(), rid);
    Ok(())
}

#[command]
pub async fn fetch_send<R: Runtime>(
    webview: Webview<R>,
    rid: ResourceId,
) -> crate::Result<FetchResponse> {
    let (req, abort_rx) = {
        let mut resources_table = webview.resources_table();
        let req = resources_table.get::<FetchRequest>(rid)?;
        let abort_rx = resources_table.take::<AbortRecveiver>(req.abort_rx_rid)?;
        (req, abort_rx)
    };

    let Some(abort_rx) = Arc::into_inner(abort_rx) else {
        return Err(Error::RequestCanceled);
    };

    let mut fut = req.fut.lock().await;

    let res = tokio::select! {
        res = fut.as_mut() => res,
        _ = abort_rx.0 => {
            let mut resources_table = webview.resources_table();
            let _ = resources_table.close(rid);
            return Err(Error::RequestCanceled);
        }
    };
    drop(fut);
    let_go_of_request(&mut webview.resources_table(), rid, req.abort_tx_rid);
    let res = res?;

    #[cfg(feature = "tracing")]
    tracing::trace!("{:?}", res);

    let status = res.status();
    let url = res.url().to_string();
    let mut headers = Vec::new();
    for (key, val) in res.headers().iter() {
        headers.push((
            key.as_str().into(),
            String::from_utf8(val.as_bytes().to_vec())?,
        ));
    }

    let mut resources_table = webview.resources_table();
    let rid = resources_table.add(ReqwestResponse::new(res));

    Ok(FetchResponse {
        status: status.as_u16(),
        status_text: status.canonical_reason().unwrap_or_default().to_string(),
        headers,
        url,
        rid,
    })
}

#[command]
pub async fn fetch_read_body<R: Runtime>(
    webview: Webview<R>,
    rid: ResourceId,
) -> crate::Result<tauri::ipc::Response> {
    let res = {
        let resources_table = webview.resources_table();
        resources_table.get::<ReqwestResponse>(rid)?
    };

    let result = res.read_chunk().await;
    if !matches!(&result, Ok(Some(_))) {
        // At the end, on an error or once cancelled the response is done:
        // close its id, unless a cancel closed it already.
        let mut resources_table = webview.resources_table();
        let same = resources_table
            .get::<ReqwestResponse>(rid)
            .map(|current| Arc::ptr_eq(&current, &res))
            .unwrap_or(false);
        if same {
            let _ = resources_table.close(rid);
        }
    }

    let Some(mut chunk) = result? else {
        // return a response with a single byte to indicate that the body is empty
        return Ok(tauri::ipc::Response::new(vec![1]));
    };

    // append a 0 byte to indicate that the body is not empty
    chunk.push(0);

    Ok(tauri::ipc::Response::new(chunk))
}

#[command]
pub async fn fetch_cancel_body<R: Runtime>(
    webview: Webview<R>,
    rid: ResourceId,
) -> crate::Result<()> {
    let mut resources_table = webview.resources_table();
    // Only a response of this plugin's is closed. One that is gone already is
    // no error: a read that found the end closed it, and 2.5.9's own fetch
    // sends this again after a cancelled read, in a promise nothing catches.
    if resources_table.get::<ReqwestResponse>(rid).is_ok() {
        resources_table.close(rid)?;
    }
    Ok(())
}

// forbidden headers per fetch spec https://fetch.spec.whatwg.org/#terminology-headers
#[cfg(not(feature = "unsafe-headers"))]
fn is_unsafe_header(header: &HeaderName) -> bool {
    matches!(
        *header,
        header::ACCEPT_CHARSET
            | header::ACCEPT_ENCODING
            | header::ACCESS_CONTROL_REQUEST_HEADERS
            | header::ACCESS_CONTROL_REQUEST_METHOD
            | header::CONNECTION
            | header::CONTENT_LENGTH
            | header::COOKIE
            | header::DATE
            | header::DNT
            | header::EXPECT
            | header::HOST
            | header::ORIGIN
            | header::REFERER
            | header::SET_COOKIE
            | header::TE
            | header::TRAILER
            | header::TRANSFER_ENCODING
            | header::UPGRADE
            | header::VIA
    ) || {
        let lower = header.as_str().to_lowercase();
        lower.starts_with("proxy-") || lower.starts_with("sec-")
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Instant;
    use tauri::Resource;
    use tokio::{
        io::{AsyncReadExt, AsyncWriteExt},
        net::TcpListener,
    };

    /// A server that sends its headers and none of the body it promises, and
    /// says how long after that the client closed the connection.
    async fn stalled_server() -> (String, tokio::sync::oneshot::Receiver<Duration>) {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap();
        let (gone_tx, gone_rx) = tokio::sync::oneshot::channel();
        tokio::spawn(async move {
            let (mut socket, _) = listener.accept().await.unwrap();
            let mut request = vec![0u8; 4096];
            let _ = socket.read(&mut request).await;
            socket
                .write_all(b"HTTP/1.1 200 OK\r\ncontent-length: 1000\r\n\r\n")
                .await
                .unwrap();
            let sent = Instant::now();
            let mut rest = [0u8; 64];
            while let Ok(read) = socket.read(&mut rest).await {
                if read == 0 {
                    break;
                }
            }
            let _ = gone_tx.send(sent.elapsed());
        });
        (format!("http://{address}/"), gone_rx)
    }

    #[tokio::test]
    async fn closing_a_response_ends_a_read_that_waits_and_the_connection() {
        let (url, gone) = stalled_server().await;
        let response = Arc::new(ReqwestResponse::new(reqwest::get(&url).await.unwrap()));
        let reader = tokio::spawn({
            let response = response.clone();
            async move { response.read_chunk().await }
        });
        tokio::time::sleep(Duration::from_millis(300)).await;
        assert!(!reader.is_finished(), "the server sent no body, so the read waits");

        response.clone().close();
        let read = tokio::time::timeout(Duration::from_secs(2), reader)
            .await
            .expect("the read ends when the response is closed")
            .unwrap();
        assert!(matches!(read, Err(Error::RequestCanceled)), "{read:?}");
        let open_for = tokio::time::timeout(Duration::from_secs(2), gone)
            .await
            .expect("the connection closes when the response is closed")
            .unwrap();
        assert!(open_for < Duration::from_secs(2), "{open_for:?}");
        // A read after the close is cancelled too, and closing again does nothing.
        assert!(matches!(response.read_chunk().await, Err(Error::RequestCanceled)));
        response.clone().close();
    }

    /// A request as `fetch` adds it, whose future would fail if polled.
    fn added_request(table: &mut ResourceTable) -> (ResourceId, ResourceId, ResourceId) {
        let rid = table.add_request(Box::pin(async { Err(Error::RequestCanceled) }));
        let req = table.get::<FetchRequest>(rid).unwrap();
        (rid, req.abort_tx_rid, req.abort_rx_rid)
    }

    #[test]
    fn a_request_cancelled_before_it_is_sent_goes_with_its_abort_sender_and_receiver() {
        let mut table = ResourceTable::default();
        let (rid, tx, rx) = added_request(&mut table);
        cancel_request(&mut table, rid);
        assert!(table.get::<FetchRequest>(rid).is_err());
        assert!(table.get::<AbortSender>(tx).is_err());
        assert!(table.get::<AbortRecveiver>(rx).is_err());
    }

    #[test]
    fn a_request_cancelled_while_sent_gets_the_abort_and_stays_for_fetch_send() {
        let mut table = ResourceTable::default();
        let (rid, tx, rx) = added_request(&mut table);
        // What fetch_send takes first.
        let receiver = Arc::into_inner(table.take::<AbortRecveiver>(rx).unwrap()).unwrap();
        cancel_request(&mut table, rid);
        assert!(receiver.0.blocking_recv().is_ok(), "the abort reached the request in flight");
        assert!(table.get::<FetchRequest>(rid).is_ok(), "fetch_send closes it on the abort");
        assert!(table.get::<AbortSender>(tx).is_err());
    }

    #[test]
    fn a_request_that_is_done_goes_with_its_abort_sender_and_a_late_cancel_is_no_error() {
        let mut table = ResourceTable::default();
        let (rid, tx, rx) = added_request(&mut table);
        let _receiver = table.take::<AbortRecveiver>(rx).unwrap();
        let_go_of_request(&mut table, rid, tx);
        assert!(table.get::<FetchRequest>(rid).is_err());
        assert!(table.get::<AbortSender>(tx).is_err());
        // Stop after the answer: nothing to cancel, and no error.
        cancel_request(&mut table, rid);
    }
}
