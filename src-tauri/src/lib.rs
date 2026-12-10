mod db;
mod exports;
mod net;
mod printer;

use db::{DbError, DbState, Op};
use net::{Net, Role};
use serde_json::Value;
use std::path::PathBuf;
use std::sync::Arc;
use tauri::{Manager, State};

type CmdResult<T> = Result<T, DbError>;

/// This till's own UI. Remote tills get "peer:<id>".
const LOCAL: &str = "local";

/// Runs an operation on the main till's database: here, or forwarded when this till is paired to another.
fn route(db: &DbState, net: &Net, op: Op) -> CmdResult<Value> {
    match net.remote() {
        Some((host, port, token)) => net::forward(&host, port, &token, &op),
        None => db.run(LOCAL, op),
    }
}

type Db<'a> = State<'a, Arc<DbState>>;
type NetS<'a> = State<'a, Arc<Net>>;

#[tauri::command(async)]
fn db_select(db: Db<'_>, net: NetS<'_>, sql: String, params: Vec<Value>) -> CmdResult<Value> {
    route(&db, &net, Op::Select { sql, params })
}

#[tauri::command(async)]
fn db_execute(db: Db<'_>, net: NetS<'_>, sql: String, params: Vec<Value>) -> CmdResult<Value> {
    route(&db, &net, Op::Execute { sql, params })
}

#[tauri::command(async)]
fn db_execute_batch(db: Db<'_>, net: NetS<'_>, sql: String) -> CmdResult<Value> {
    route(&db, &net, Op::Batch { sql })
}

#[tauri::command(async)]
fn db_begin(db: Db<'_>, net: NetS<'_>) -> CmdResult<Value> {
    route(&db, &net, Op::Begin)
}

#[tauri::command(async)]
fn db_commit(db: Db<'_>, net: NetS<'_>) -> CmdResult<Value> {
    route(&db, &net, Op::Commit)
}

#[tauri::command(async)]
fn db_rollback(db: Db<'_>, net: NetS<'_>) -> CmdResult<Value> {
    route(&db, &net, Op::Rollback)
}

/// Called when the UI (re)loads: rolls back a transaction left open by a
/// webview reload so the next BEGIN does not fail. Returns where the data lives.
#[tauri::command(async)]
fn db_reset(db: Db<'_>, net: NetS<'_>) -> CmdResult<String> {
    route(&db, &net, Op::Reset)?;
    Ok(match net.remote() {
        Some((host, port, _)) => format!("http://{host}:{port}"),
        None => db.path.to_string_lossy().into_owned(),
    })
}

#[tauri::command(async)]
fn db_backup(state: Db<'_>, net: NetS<'_>, app: tauri::AppHandle, dir: Option<String>, stamp: String, keep_days: Option<u64>) -> CmdResult<String> {
    let dir = match dir.filter(|d| !d.trim().is_empty()) {
        Some(d) => PathBuf::from(d),
        None => app.path().app_data_dir().map_err(|e| DbError { message: e.to_string() })?.join("backups"),
    };
    if net.remote().is_some() {
        return Err(DbError { message: "client_no_backup".into() }); // the main till keeps the data and the backups
    }
    let g = state.lock()?;
    let dest = db::backup(&g.conn, &dir, &stamp, keep_days.unwrap_or(30))?;
    Ok(dest.to_string_lossy().into_owned())
}

#[tauri::command(async)]
fn printer_send(target: printer::Target, data: Vec<u8>) -> Result<(), String> {
    printer::send(&target, &data)
}

#[tauri::command(async)]
fn printer_list() -> Vec<String> {
    printer::list()
}

fn exports_dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    Ok(app.path().document_dir().map_err(|e| e.to_string())?.join("POS").join("Exports"))
}

#[tauri::command(async)]
fn export_save(app: tauri::AppHandle, name: String, data: Vec<u8>) -> Result<String, String> {
    let dir = exports_dir(&app)?;
    exports::save(&dir, &name, &data).map(|p| p.to_string_lossy().into_owned()).map_err(|e| e.to_string())
}

#[tauri::command(async)]
fn export_reveal(app: tauri::AppHandle, path: String) -> Result<(), String> {
    let path = PathBuf::from(path);
    // Only ever reveal files this app saved.
    if path.parent() != Some(exports_dir(&app)?.as_path()) {
        return Err("not an export".into());
    }
    exports::reveal(&path).map_err(|e| e.to_string())
}

#[derive(serde::Serialize)]
struct NetStatus {
    role: Role,
    port: u16,
    host: Option<String>,
    device_id: Option<String>,
    sharing: bool,
    error: Option<String>,
    addresses: Vec<String>,
    peers: Vec<PeerInfo>,
    version: &'static str,
}

#[derive(serde::Serialize)]
struct PeerInfo {
    id: String,
    name: String,
    paired_at: u64,
    last_seen: Option<u64>,
}

#[tauri::command(async)]
fn net_status(net: NetS<'_>) -> NetStatus {
    let c = net.snapshot();
    NetStatus {
        role: c.role,
        port: c.port,
        host: c.host,
        device_id: c.device_id,
        sharing: net.running(),
        error: net.error.lock().ok().and_then(|e| e.clone()),
        addresses: if c.role == Role::Client { vec![] } else { net::local_addresses() },
        peers: c.peers.into_iter().map(|p| PeerInfo { id: p.id, name: p.name, paired_at: p.paired_at, last_seen: p.last_seen }).collect(),
        version: net::VERSION,
    }
}

/// Main till: turn sharing on or off.
#[tauri::command(async)]
fn net_share(db: Db<'_>, net: NetS<'_>, on: bool, port: Option<u16>) -> CmdResult<()> {
    if net.remote().is_some() {
        return Err(DbError { message: "client_cannot_share".into() });
    }
    net.update(|c| {
        c.role = if on { Role::Host } else { Role::Standalone };
        if let Some(p) = port.filter(|p| *p >= 1024) {
            c.port = p;
        }
    })?;
    if on { net.start(db.inner().clone()) } else { net.stop(); Ok(()) }
}

#[tauri::command(async)]
fn net_code(net: NetS<'_>) -> CmdResult<String> {
    net.new_code()
}

#[tauri::command(async)]
fn net_forget(net: NetS<'_>, id: String) -> CmdResult<()> {
    net.update(|c| c.peers.retain(|p| p.id != id)).map(|_| ())
}

/// Other till: pair with the main till. The UI reloads afterwards to use its data.
#[tauri::command(async)]
fn net_join(net: NetS<'_>, host: String, port: Option<u16>, code: String, name: String) -> CmdResult<()> {
    let host = host.trim().to_string();
    if host.is_empty() {
        return Err(DbError { message: "host_required".into() });
    }
    let port = port.unwrap_or(net::DEFAULT_PORT);
    let token = net::pair(&host, port, code.trim(), &name)?;
    net.stop();
    net.update(|c| {
        c.role = Role::Client;
        c.host = Some(host);
        c.port = port;
        c.token = Some(token);
        c.device_id = None;
    })
    .map(|_| ())
}

/// Other till: remember which device row is ours on the main till.
#[tauri::command(async)]
fn net_set_device(net: NetS<'_>, id: String) -> CmdResult<()> {
    net.update(|c| c.device_id = Some(id)).map(|_| ())
}

/// Other till: stop using the main till and go back to this computer's own data.
#[tauri::command(async)]
fn net_leave(net: NetS<'_>) -> CmdResult<()> {
    net.update(|c| {
        c.role = Role::Standalone;
        c.host = None;
        c.token = None;
        c.device_id = None;
    })
    .map(|_| ())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .setup(|app| {
            let dir = app.path().app_data_dir()?;
            let path = dir.join("pos.db");
            let conn = db::open(&path).map_err(|e| e.message)?;
            let db = Arc::new(DbState::new(conn, path));
            let net = Arc::new(Net::load(dir.join("network.json")));
            if net.snapshot().role == Role::Host {
                if let Err(e) = net.start(db.clone()) {
                    eprintln!("network sharing could not start: {}", e.message);
                }
            }
            app.manage(db);
            app.manage(net);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            db_select,
            db_execute,
            db_execute_batch,
            db_begin,
            db_commit,
            db_rollback,
            db_reset,
            db_backup,
            printer_send,
            printer_list,
            export_save,
            export_reveal,
            net_status,
            net_share,
            net_code,
            net_forget,
            net_join,
            net_set_device,
            net_leave
        ])
        .run(tauri::generate_context!())
        .expect("error while running the POS app");
}
