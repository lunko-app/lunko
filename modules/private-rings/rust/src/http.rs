//! The wallet's network path in this build: plain HTTP/1.1 to Lunko Edge on this device's
//! loopback (the development stand forwards it to Edge). Every request of the wallet goes to
//! Edge, which adds the provider key; nothing here talks to a third party. A build that reaches
//! Edge over HTTPS needs the app's own HTTP client as the transport instead.

use std::{
    collections::HashMap,
    fs::File,
    io::{BufRead, BufReader, Read, Write},
    net::{SocketAddr, TcpStream},
    time::Duration,
};

use spr_mobile::{Transport, TransportFailure, TransportOutcome, TransportRequest, TransportResponse};

/// A request without its own bound, such as an RPC call or a part of a proving key.
const DEFAULT_TIMEOUT: Duration = Duration::from_secs(90);
const CONNECT_TIMEOUT: Duration = Duration::from_secs(5);
/// Answers kept in memory (indexer pages, RPC results). Proving keys go to files.
const MAX_IN_MEMORY: u64 = 64 << 20;

/// Where Edge listens: `http://127.0.0.1:<port>` or `http://localhost:<port>`.
pub struct Edge {
    port: u16,
}

impl Edge {
    pub fn parse(url: &str) -> Result<Edge, String> {
        let rest = url
            .strip_prefix("http://")
            .ok_or_else(|| "this build reaches Edge over loopback http only".to_string())?;
        let authority = rest.split('/').next().unwrap_or_default();
        let (host, port) = authority
            .rsplit_once(':')
            .ok_or_else(|| "the Edge address needs a port".to_string())?;
        if host != "127.0.0.1" && host != "localhost" {
            return Err("this build reaches Edge over loopback http only".into());
        }
        let port = port.parse().map_err(|_| "the Edge port is not a number".to_string())?;
        Ok(Edge { port })
    }

    fn address(&self) -> SocketAddr {
        SocketAddr::from(([127, 0, 0, 1], self.port))
    }
}

/// The wallet's transport: each request answered here, on the wallet's own worker thread.
pub fn transport() -> Transport {
    Transport::new(|request| {
        let outcome = match exchange(&request) {
            Ok(response) => TransportOutcome { response: Some(response), failure: None },
            Err(failure) => TransportOutcome { response: None, failure: Some(failure) },
        };
        Box::pin(async move { outcome })
    })
}

fn failed(message: impl Into<String>, status: Option<u16>) -> TransportFailure {
    TransportFailure { message: message.into(), status }
}

/// One JSON-RPC call to Edge, outside the wallet (balances, airdrops).
pub fn json_rpc(edge: &str, path: &str, body: &serde_json::Value) -> Result<serde_json::Value, String> {
    let request = TransportRequest {
        method: "POST".into(),
        url: format!("{edge}{path}"),
        headers: HashMap::from([("content-type".to_string(), "application/json".to_string())]),
        body: serde_json::to_vec(body).map_err(|error| error.to_string())?,
        max_response_bytes: None,
        timeout_ms: Some(30_000),
        download_path: None,
    };
    let response = exchange(&request).map_err(|failure| failure.message)?;
    let value: serde_json::Value =
        serde_json::from_slice(&response.body).map_err(|_| format!("Edge answered {} without JSON", response.status))?;
    if response.status != 200 {
        let code = value["error"].as_str().unwrap_or("error");
        return Err(format!("Edge answered {}: {code}", response.status));
    }
    if let Some(error) = value.get("error") {
        return Err(format!("RPC error: {error}"));
    }
    Ok(value["result"].clone())
}

fn exchange(request: &TransportRequest) -> Result<TransportResponse, TransportFailure> {
    let edge = Edge::parse(&request.url).map_err(|message| failed(message, None))?;
    let path = request.url["http://".len()..]
        .find('/')
        .map(|start| &request.url["http://".len() + start..])
        .unwrap_or("/");
    let timeout = request
        .timeout_ms
        .map(|ms| Duration::from_millis(ms.into()))
        .unwrap_or(DEFAULT_TIMEOUT);

    let mut stream = TcpStream::connect_timeout(&edge.address(), CONNECT_TIMEOUT)
        .map_err(|error| failed(format!("Edge is not reachable: {error}"), None))?;
    stream.set_read_timeout(Some(timeout)).ok();
    stream.set_write_timeout(Some(timeout)).ok();

    let mut head = format!(
        "{} {path} HTTP/1.1\r\nhost: 127.0.0.1:{}\r\nconnection: close\r\ncontent-length: {}\r\n",
        request.method,
        edge.port,
        request.body.len()
    );
    for (name, value) in &request.headers {
        let clean = |text: &str| !text.contains(['\r', '\n']);
        if clean(name) && clean(value) && !name.eq_ignore_ascii_case("content-length") && !name.eq_ignore_ascii_case("host") {
            head.push_str(&format!("{name}: {value}\r\n"));
        }
    }
    head.push_str("\r\n");
    stream
        .write_all(head.as_bytes())
        .and_then(|_| stream.write_all(&request.body))
        .map_err(|error| failed(format!("sending to Edge failed: {error}"), None))?;

    let mut reader = BufReader::new(stream);
    let mut line = String::new();
    reader
        .read_line(&mut line)
        .map_err(|error| failed(format!("Edge did not answer: {error}"), None))?;
    let status: u16 = line
        .split_whitespace()
        .nth(1)
        .and_then(|code| code.parse().ok())
        .ok_or_else(|| failed("Edge answered without a status", None))?;

    let mut headers = HashMap::new();
    loop {
        line.clear();
        reader
            .read_line(&mut line)
            .map_err(|error| failed(format!("reading Edge's headers failed: {error}"), Some(status)))?;
        let header = line.trim_end();
        if header.is_empty() {
            break;
        }
        if let Some((name, value)) = header.split_once(':') {
            headers.insert(name.trim().to_ascii_lowercase(), value.trim().to_string());
        }
    }

    let limit = request.max_response_bytes.map(u64::from).unwrap_or(MAX_IN_MEMORY);
    let length = headers.get("content-length").and_then(|value| value.parse::<u64>().ok());
    if length.is_some_and(|length| length > limit) {
        return Err(failed("the answer is larger than the wallet asked for", Some(status)));
    }
    let chunked = headers
        .get("transfer-encoding")
        .is_some_and(|value| value.eq_ignore_ascii_case("chunked"));
    let source: Box<dyn Read> = if chunked {
        Box::new(Chunked { inner: reader, left: 0, done: false })
    } else {
        Box::new(reader)
    };
    // Read the declared length exactly, or one byte past the limit to notice an oversized answer.
    let cap = match length {
        Some(length) if !chunked => length,
        _ => limit + 1,
    };
    let mut body = source.take(cap);

    let read_failed = |error: std::io::Error| failed(format!("reading Edge's answer failed: {error}"), Some(status));
    match (&request.download_path, status) {
        (Some(path), 200 | 206) => {
            let mut file = File::create(path).map_err(|error| failed(format!("cannot write the key part: {error}"), Some(status)))?;
            let copied = std::io::copy(&mut body, &mut file).map_err(read_failed)?;
            if copied > limit || length.is_some_and(|length| copied != length) {
                return Err(failed("the key part broke off", Some(status)));
            }
            Ok(TransportResponse { status, headers, body: Vec::new() })
        }
        _ => {
            let mut bytes = Vec::new();
            body.read_to_end(&mut bytes).map_err(read_failed)?;
            if bytes.len() as u64 > limit || length.is_some_and(|length| bytes.len() as u64 != length) {
                return Err(failed("Edge's answer broke off or is too large", Some(status)));
            }
            Ok(TransportResponse { status, headers, body: bytes })
        }
    }
}

/// A `transfer-encoding: chunked` body.
struct Chunked<R: BufRead> {
    inner: R,
    left: u64,
    done: bool,
}

impl<R: BufRead> Read for Chunked<R> {
    fn read(&mut self, buffer: &mut [u8]) -> std::io::Result<usize> {
        if self.done || buffer.is_empty() {
            return Ok(0);
        }
        if self.left == 0 {
            let mut size = String::new();
            self.inner.read_line(&mut size)?;
            let size = size.trim().split(';').next().unwrap_or_default();
            self.left = u64::from_str_radix(size, 16)
                .map_err(|_| std::io::Error::new(std::io::ErrorKind::InvalidData, "bad chunk size"))?;
            if self.left == 0 {
                self.done = true;
                return Ok(0);
            }
        }
        let wanted = buffer.len().min(usize::try_from(self.left).unwrap_or(usize::MAX));
        let read = self.inner.read(&mut buffer[..wanted])?;
        if read == 0 {
            return Err(std::io::Error::new(std::io::ErrorKind::UnexpectedEof, "chunk broke off"));
        }
        self.left -= read as u64;
        if self.left == 0 {
            let mut end = String::new();
            self.inner.read_line(&mut end)?;
        }
        Ok(read)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn edge_must_be_loopback_http() {
        assert!(Edge::parse("http://127.0.0.1:8787").is_ok());
        assert!(Edge::parse("http://localhost:8787/spr/devnet/rpc").is_ok());
        assert!(Edge::parse("https://edge.example").is_err());
        assert!(Edge::parse("http://10.0.2.2:8787").is_err());
        assert!(Edge::parse("http://127.0.0.1").is_err());
    }

    #[test]
    fn chunked_bodies_are_joined() {
        let raw = b"4\r\nWiki\r\n5\r\npedia\r\n0\r\n\r\n";
        let mut body = Chunked { inner: &raw[..], left: 0, done: false };
        let mut text = String::new();
        body.read_to_string(&mut text).unwrap();
        assert_eq!(text, "Wikipedia");
    }
}
