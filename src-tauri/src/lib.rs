mod db;
mod exports;
mod printer;

use db::{DbError, DbState};
use serde_json::{Map, Value};
use std::path::PathBuf;
use std::sync::Mutex;
use tauri::{Manager, State};

type CmdResult<T> = Result<T, DbError>;

fn lock<'a>(state: &'a State<'_, DbState>) -> CmdResult<std::sync::MutexGuard<'a, rusqlite::Connection>> {
    state.conn.lock().map_err(|_| DbError { message: "database lock poisoned".into() })
}

#[tauri::command(async)]
fn db_select(state: State<'_, DbState>, sql: String, params: Vec<Value>) -> CmdResult<Vec<Map<String, Value>>> {
    let conn = lock(&state)?;
    db::select(&conn, &sql, &params)
}

#[tauri::command(async)]
fn db_execute(state: State<'_, DbState>, sql: String, params: Vec<Value>) -> CmdResult<Map<String, Value>> {
    let conn = lock(&state)?;
    let changes = db::execute(&conn, &sql, &params)?;
    let mut m = Map::new();
    m.insert("changes".into(), Value::from(changes));
    Ok(m)
}

#[tauri::command(async)]
fn db_execute_batch(state: State<'_, DbState>, sql: String) -> CmdResult<()> {
    let conn = lock(&state)?;
    Ok(conn.execute_batch(&sql)?)
}

#[tauri::command(async)]
fn db_begin(state: State<'_, DbState>) -> CmdResult<()> {
    let conn = lock(&state)?;
    Ok(conn.execute_batch("BEGIN IMMEDIATE")?)
}

#[tauri::command(async)]
fn db_commit(state: State<'_, DbState>) -> CmdResult<()> {
    let conn = lock(&state)?;
    Ok(conn.execute_batch("COMMIT")?)
}

#[tauri::command(async)]
fn db_rollback(state: State<'_, DbState>) -> CmdResult<()> {
    let conn = lock(&state)?;
    if !conn.is_autocommit() {
        conn.execute_batch("ROLLBACK")?;
    }
    Ok(())
}

/// Called when the UI (re)loads: rolls back a transaction left open by a
/// webview reload so the next BEGIN does not fail.
#[tauri::command(async)]
fn db_reset(state: State<'_, DbState>) -> CmdResult<String> {
    let conn = lock(&state)?;
    if !conn.is_autocommit() {
        conn.execute_batch("ROLLBACK")?;
    }
    Ok(state.path.to_string_lossy().into_owned())
}

#[tauri::command(async)]
fn db_backup(state: State<'_, DbState>, app: tauri::AppHandle, dir: Option<String>, stamp: String, keep_days: Option<u64>) -> CmdResult<String> {
    let dir = match dir.filter(|d| !d.trim().is_empty()) {
        Some(d) => PathBuf::from(d),
        None => app.path().app_data_dir().map_err(|e| DbError { message: e.to_string() })?.join("backups"),
    };
    let conn = lock(&state)?;
    let dest = db::backup(&conn, &dir, &stamp, keep_days.unwrap_or(30))?;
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

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            let dir = app.path().app_data_dir()?;
            let path = dir.join("pos.db");
            let conn = db::open(&path).map_err(|e| e.message)?;
            app.manage(DbState { conn: Mutex::new(conn), path });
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
            export_reveal
        ])
        .run(tauri::generate_context!())
        .expect("error while running the POS app");
}
