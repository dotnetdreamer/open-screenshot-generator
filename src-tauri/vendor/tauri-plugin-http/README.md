# tauri-plugin-http 2.5.9, patched

This is tauri-plugin-http 2.5.9 from crates.io (Apache-2.0 OR MIT, the licence files are
here), with one fix taken from 2.10.0, one that 2.8.1 made the same way, and one of its
own. `src-tauri/Cargo.toml` puts it in place of the crates.io copy with `[patch.crates-io]`.

## Why

In 2.5.9 a body read that waits for the server holds the response. Closing the response
(`fetch_cancel_body`) only took it out of the resource table, so after Stop the connection
stayed open until the server sent more or closed it. With a server that stalls, that is
forever: the client has no read timeout. Growth's Stop (src/lib/desktopFetch.ts) and the AI
bridge and SEO checks, which use the plugin's own fetch, all hit this.

2.10.0 fixes it, but needs Tauri 2.13, and the app is on 2.12. So this copy carries the same
fix until then.

## What changed

Only `src/commands.rs`, and a dev-dependency on tokio for its test:

- `ReqwestResponse` keeps the response behind a lock with a cancel signal, as 2.10.0 does.
  Closing it (`tauri::Resource::close`, which `ResourceTable::close` calls) ends a read that
  waits, and the response and its connection go at once.
- `fetch_read_body` closes the id itself at the end of the body, on an error or once
  cancelled, unless a cancel closed it first.
- `fetch_cancel_body` closes only this plugin's responses, and an id that is gone already is
  no error. That differs from 2.10.0, which answers with an error: 2.10.0's JavaScript expects
  that, while 2.5.9's, which the app still ships, sends a second close after a cancelled read
  in a promise nothing catches.
- A request leaves the table once it is done. 2.5.9 kept every request (`FetchRequest`) and
  its abort sender until the window closed, and a request cancelled before it was sent kept
  its abort receiver too (the eighth audit's review). `fetch_send` now closes the request and
  its abort sender when the answer or the failure comes, as 2.8.1 does (tauri-apps
  plugins-workspace #3669), and `fetch_cancel` closes a request that was never sent, with its
  receiver. A cancel of a request that is done or gone is no error, for the same reason as
  `fetch_cancel_body`.

## Test

One test starts a server that sends headers and then nothing, and checks that closing the
response ends the waiting read and the connection within two seconds. Three more check which
parts of a request are left in the table after a cancel before sending, a cancel while sent,
and the end of a request:

```sh
cargo test --manifest-path src-tauri/vendor/tauri-plugin-http/Cargo.toml --target-dir <a folder outside the repo>
```

The run writes a Cargo.lock here, which .gitignore leaves out.

## When to remove it

When the app moves to Tauri 2.13 and tauri-plugin-http 2.10 or later: delete this folder and
the `[patch.crates-io]` entry, then check that Stop still closes a stalled answer's
connection. 2.10.0's JavaScript must ship with it, since its Rust answers a second close
with an error.
