//! Several tills in one shop, over the shop's own network (no internet needed).
//!
//! One till is the **main till**: it keeps the only database and, when sharing
//! is on, answers on a small HTTP port. Other tills are **paired** to it with a
//! one-time 6-digit code and from then on send every SQL operation to it
//! (`/rpc`), authenticated with a long random token. The main till runs each
//! operation through the same transaction gate as its own, so a sale on one
//! till is never interleaved with a sale on another.
//!
//! Plain HTTP on the local network: tokens are 256-bit random values, stored
//! hashed on the main till; codes expire after 10 minutes or 5 wrong tries.

use crate::db::{DbError, DbState, Op};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::io::Read;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

pub const DEFAULT_PORT: u16 = 47800;
pub const VERSION: &str = env!("CARGO_PKG_VERSION");
const CODE_TTL: Duration = Duration::from_secs(600);
const MAX_BODY: usize = 8 * 1024 * 1024;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum Role {
    #[default]
    Standalone,
    Host,
    Client,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Peer {
    pub id: String,
    pub name: String,
    pub token_hash: String,
    pub paired_at: u64,
    #[serde(default)]
    pub last_seen: Option<u64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Config {
    #[serde(default)]
    pub role: Role,
    #[serde(default = "default_port")]
    pub port: u16,
    /// Client: the main till's address.
    #[serde(default)]
    pub host: Option<String>,
    #[serde(default)]
    pub token: Option<String>,
    /// Client: this till's row in the main till's `device` table.
    #[serde(default)]
    pub device_id: Option<String>,
    /// Host: tills allowed in.
    #[serde(default)]
    pub peers: Vec<Peer>,
}

fn default_port() -> u16 {
    DEFAULT_PORT
}

impl Default for Config {
    fn default() -> Self {
        Config { role: Role::Standalone, port: DEFAULT_PORT, host: None, token: None, device_id: None, peers: vec![] }
    }
}

struct Code {
    code: String,
    issued: Instant,
    misses: u8,
}

pub struct Net {
    path: PathBuf,
    pub config: Mutex<Config>,
    code: Mutex<Option<Code>>,
    server: Mutex<Option<Arc<tiny_http::Server>>>,
    pub error: Mutex<Option<String>>,
}

fn now() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0)
}

fn random_hex(bytes: usize) -> String {
    let mut b = vec![0u8; bytes];
    getrandom::getrandom(&mut b).expect("system random source");
    b.iter().map(|x| format!("{x:02x}")).collect()
}

pub fn hash(token: &str) -> String {
    Sha256::digest(token.as_bytes()).iter().map(|x| format!("{x:02x}")).collect()
}

fn random_code() -> String {
    let mut b = [0u8; 4];
    getrandom::getrandom(&mut b).expect("system random source");
    format!("{:06}", u32::from_le_bytes(b) % 1_000_000)
}

/// Constant-time comparison so a wrong code or token leaks nothing through timing.
fn same(a: &str, b: &str) -> bool {
    a.len() == b.len() && a.bytes().zip(b.bytes()).fold(0u8, |acc, (x, y)| acc | (x ^ y)) == 0
}

fn err(message: impl Into<String>) -> DbError {
    DbError { message: message.into() }
}

impl Net {
    pub fn load(path: PathBuf) -> Self {
        let config = std::fs::read_to_string(&path).ok().and_then(|s| serde_json::from_str(&s).ok()).unwrap_or_default();
        Net { path, config: Mutex::new(config), code: Mutex::new(None), server: Mutex::new(None), error: Mutex::new(None) }
    }

    pub fn snapshot(&self) -> Config {
        self.config.lock().map(|c| c.clone()).unwrap_or_default()
    }

    pub fn save(&self, c: &Config) -> Result<(), DbError> {
        if let Some(dir) = self.path.parent() {
            std::fs::create_dir_all(dir)?;
        }
        let tmp = self.path.with_extension("json.tmp");
        std::fs::write(&tmp, serde_json::to_vec_pretty(c).map_err(|e| err(e.to_string()))?)?;
        std::fs::rename(&tmp, &self.path)?;
        *self.config.lock().map_err(|_| err("config lock"))? = c.clone();
        Ok(())
    }

    pub fn update(&self, f: impl FnOnce(&mut Config)) -> Result<Config, DbError> {
        let mut c = self.snapshot();
        f(&mut c);
        self.save(&c)?;
        Ok(c)
    }

    /// Client mode: where to send operations.
    pub fn remote(&self) -> Option<(String, u16, String)> {
        let c = self.config.lock().ok()?;
        match (c.role, &c.host, &c.token) {
            (Role::Client, Some(h), Some(t)) => Some((h.clone(), c.port, t.clone())),
            _ => None,
        }
    }

    pub fn running(&self) -> bool {
        self.server.lock().map(|s| s.is_some()).unwrap_or(false)
    }

    pub fn new_code(&self) -> Result<String, DbError> {
        if !self.running() {
            return Err(err("sharing_off"));
        }
        let code = random_code();
        *self.code.lock().map_err(|_| err("code lock"))? = Some(Code { code: code.clone(), issued: Instant::now(), misses: 0 });
        Ok(code)
    }

    fn redeem(&self, code: &str) -> bool {
        let Ok(mut slot) = self.code.lock() else { return false };
        let ok = match slot.as_mut() {
            Some(c) if c.issued.elapsed() < CODE_TTL && same(&c.code, code) => true,
            Some(c) => {
                c.misses += 1;
                if c.misses >= 5 {
                    *slot = None;
                }
                return false;
            }
            None => false,
        };
        if ok {
            *slot = None; // one code, one till
        }
        ok
    }

    pub fn stop(&self) {
        if let Ok(mut s) = self.server.lock() {
            if let Some(server) = s.take() {
                server.unblock();
            }
        }
    }

    pub fn start(self: &Arc<Self>, db: Arc<DbState>) -> Result<(), DbError> {
        self.stop();
        let port = self.snapshot().port;
        let server = match tiny_http::Server::http(("0.0.0.0", port)) {
            Ok(s) => Arc::new(s),
            Err(e) => {
                let msg = format!("port_in_use:{port}:{e}");
                *self.error.lock().map_err(|_| err("lock"))? = Some(msg.clone());
                return Err(err(msg));
            }
        };
        *self.error.lock().map_err(|_| err("lock"))? = None;
        *self.server.lock().map_err(|_| err("lock"))? = Some(server.clone());
        let net = self.clone();
        std::thread::spawn(move || {
            for req in server.incoming_requests() {
                let net = net.clone();
                let db = db.clone();
                // One thread per request: a till waiting on another till's transaction must not block the rest.
                std::thread::spawn(move || handle(&net, &db, req));
            }
        });
        Ok(())
    }

    fn peer_for(&self, token: &str) -> Option<Peer> {
        let h = hash(token);
        let c = self.config.lock().ok()?;
        c.peers.iter().find(|p| same(&p.token_hash, &h)).cloned()
    }
}

fn respond(req: tiny_http::Request, status: u16, body: Value) {
    let header = tiny_http::Header::from_bytes("Content-Type", "application/json").expect("static header");
    let _ = req.respond(tiny_http::Response::from_string(body.to_string()).with_status_code(status).with_header(header));
}

fn header<'a>(req: &'a tiny_http::Request, name: &str) -> Option<&'a str> {
    req.headers().iter().find(|h| h.field.as_str().as_str().eq_ignore_ascii_case(name)).map(|h| h.value.as_str())
}

#[derive(Deserialize)]
struct PairBody {
    code: String,
    name: String,
}

fn handle(net: &Net, db: &DbState, mut req: tiny_http::Request) {
    let path = req.url().split('?').next().unwrap_or("").to_string();
    let method = req.method().clone();
    if method == tiny_http::Method::Get && path == "/ping" {
        return respond(req, 200, json!({ "app": "pos-core", "version": VERSION }));
    }
    if method != tiny_http::Method::Post {
        return respond(req, 404, json!({ "error": "not_found" }));
    }
    if header(&req, "X-Pos-Version") != Some(VERSION) {
        return respond(req, 409, json!({ "error": "version_mismatch", "version": VERSION }));
    }
    let mut body = Vec::new();
    if req.as_reader().take(MAX_BODY as u64 + 1).read_to_end(&mut body).is_err() || body.len() > MAX_BODY {
        return respond(req, 413, json!({ "error": "too_large" }));
    }
    match path.as_str() {
        "/pair" => {
            let Ok(b) = serde_json::from_slice::<PairBody>(&body) else { return respond(req, 400, json!({ "error": "bad_request" })) };
            if !net.redeem(b.code.trim()) {
                return respond(req, 403, json!({ "error": "wrong_code" }));
            }
            let token = random_hex(32);
            let id = random_hex(8);
            let name: String = b.name.trim().chars().take(40).collect();
            let peer = Peer { id: id.clone(), name, token_hash: hash(&token), paired_at: now(), last_seen: None };
            match net.update(|c| c.peers.push(peer)) {
                Ok(_) => respond(req, 200, json!({ "token": token, "peer_id": id })),
                Err(e) => respond(req, 500, json!({ "error": e.message })),
            }
        }
        "/rpc" => {
            let token = header(&req, "Authorization").and_then(|v| v.strip_prefix("Bearer ")).unwrap_or("").to_string();
            let Some(peer) = net.peer_for(&token) else { return respond(req, 401, json!({ "error": "not_paired" })) };
            let Ok(op) = serde_json::from_slice::<Op>(&body) else { return respond(req, 400, json!({ "error": "bad_request" })) };
            if let Ok(mut c) = net.config.lock() {
                if let Some(p) = c.peers.iter_mut().find(|p| p.id == peer.id) {
                    p.last_seen = Some(now()); // in memory; written with the next save
                }
            }
            match db.run(&format!("peer:{}", peer.id), op) {
                Ok(v) => respond(req, 200, json!({ "ok": v })),
                Err(e) => respond(req, 422, json!({ "error": e.message })),
            }
        }
        _ => respond(req, 404, json!({ "error": "not_found" })),
    }
}

// ---- client side ---------------------------------------------------------

fn agent() -> ureq::Agent {
    ureq::AgentBuilder::new().timeout_connect(Duration::from_secs(4)).timeout(Duration::from_secs(25)).build()
}

fn call(host: &str, port: u16, path: &str, token: Option<&str>, body: &Value) -> Result<Value, DbError> {
    let url = format!("http://{}:{}{}", host_for_url(host), port, path);
    let mut r = agent().post(&url).set("X-Pos-Version", VERSION).set("Content-Type", "application/json");
    if let Some(t) = token {
        r = r.set("Authorization", &format!("Bearer {t}"));
    }
    match r.send_string(&body.to_string()) {
        Ok(resp) => resp.into_string().ok().and_then(|s| serde_json::from_str(&s).ok()).ok_or_else(|| err("host_bad_reply")),
        Err(ureq::Error::Status(_, resp)) => {
            let v: Value = resp.into_string().ok().and_then(|s| serde_json::from_str(&s).ok()).unwrap_or(Value::Null);
            Err(err(v["error"].as_str().unwrap_or("host_bad_reply").to_string()))
        }
        Err(ureq::Error::Transport(_)) => Err(err("host_unreachable")),
    }
}

fn host_for_url(h: &str) -> String {
    if h.contains(':') && !h.starts_with('[') { format!("[{h}]") } else { h.to_string() }
}

/// Sends one database operation to the main till.
pub fn forward(host: &str, port: u16, token: &str, op: &Op) -> Result<Value, DbError> {
    let body = serde_json::to_value(op).map_err(|e| err(e.to_string()))?;
    let v = call(host, port, "/rpc", Some(token), &body)?;
    Ok(v.get("ok").cloned().unwrap_or(Value::Null))
}

/// Pairs this till with a main till; returns the token.
pub fn pair(host: &str, port: u16, code: &str, name: &str) -> Result<String, DbError> {
    let v = call(host, port, "/pair", None, &json!({ "code": code, "name": name }))?;
    v["token"].as_str().map(str::to_string).ok_or_else(|| err("host_bad_reply"))
}

/// This machine's address on the shop network, for the main till to display.
/// No packet is sent: connecting a UDP socket only picks the outgoing interface.
pub fn local_addresses() -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for probe in ["192.168.1.1:9", "10.0.0.1:9", "172.16.0.1:9", "8.8.8.8:9"] {
        if let Ok(s) = std::net::UdpSocket::bind("0.0.0.0:0") {
            if s.connect(probe).is_ok() {
                if let Ok(a) = s.local_addr() {
                    let ip = a.ip();
                    if !ip.is_loopback() && !ip.is_unspecified() && !out.contains(&ip.to_string()) {
                        out.push(ip.to_string());
                    }
                }
            }
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp(name: &str) -> PathBuf {
        std::env::temp_dir().join(format!("pos-net-{}-{name}", std::process::id()))
    }

    #[test]
    fn pairing_and_rpc_over_http() {
        let dir = temp("e2e");
        let conn = crate::db::open(&dir.join("main.db")).unwrap();
        conn.execute_batch("CREATE TABLE t (n INTEGER)").unwrap();
        let db = Arc::new(DbState::new(conn, dir.join("main.db")));
        let net = Arc::new(Net::load(dir.join("network.json")));
        net.update(|c| { c.role = Role::Host; c.port = 47911; }).unwrap();
        assert_eq!(net.new_code().unwrap_err().message, "sharing_off");
        net.start(db.clone()).unwrap();
        let code = net.new_code().unwrap();

        assert_eq!(pair("127.0.0.1", 47911, "000000x", "Till 2").unwrap_err().message, "wrong_code");
        let token = pair("127.0.0.1", 47911, &code, "Till 2").unwrap();
        assert_eq!(pair("127.0.0.1", 47911, &code, "Again").unwrap_err().message, "wrong_code", "codes are single use");
        assert_eq!(net.snapshot().peers.len(), 1);
        assert_ne!(net.snapshot().peers[0].token_hash, token, "only the hash is kept");

        forward("127.0.0.1", 47911, &token, &Op::Begin).unwrap();
        forward("127.0.0.1", 47911, &token, &Op::Execute { sql: "INSERT INTO t VALUES (?)".into(), params: vec![json!(7)] }).unwrap();
        forward("127.0.0.1", 47911, &token, &Op::Commit).unwrap();
        let rows = forward("127.0.0.1", 47911, &token, &Op::Select { sql: "SELECT n FROM t".into(), params: vec![] }).unwrap();
        assert_eq!(rows, json!([{ "n": 7 }]));
        let e = forward("127.0.0.1", 47911, &token, &Op::Select { sql: "SELECT nope FROM t".into(), params: vec![] }).unwrap_err();
        assert!(e.message.contains("nope"), "{}", e.message);
        assert_eq!(forward("127.0.0.1", 47911, "bad", &Op::Begin).unwrap_err().message, "not_paired");

        net.stop();
        std::thread::sleep(Duration::from_millis(100));
        assert_eq!(forward("127.0.0.1", 47911, &token, &Op::Begin).unwrap_err().message, "host_unreachable");
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn five_wrong_codes_burn_the_code() {
        let net = Net::load(temp("burn").join("n.json"));
        *net.code.lock().unwrap() = Some(Code { code: "123456".into(), issued: Instant::now(), misses: 0 });
        for _ in 0..5 {
            assert!(!net.redeem("000000"));
        }
        assert!(!net.redeem("123456"));
    }
}
