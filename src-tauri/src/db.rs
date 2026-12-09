//! SQLite bridge. One connection, owned by the Rust side, behind a mutex.
//!
//! All business logic lives in TypeScript (src/core). Rust only executes SQL,
//! so the UI cannot corrupt the file and every write goes through one place.
//! The connection runs in WAL mode with synchronous=FULL: once a COMMIT
//! returns, the sale is on disk even if the power is cut a millisecond later.

use rusqlite::{types::ValueRef, Connection, ToSql};
use serde::Serialize;
use serde_json::{Map, Value};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, SystemTime};

pub struct DbState {
    pub conn: Mutex<Connection>,
    pub path: PathBuf,
}

#[derive(Debug, Serialize)]
pub struct DbError {
    pub message: String,
}

impl From<rusqlite::Error> for DbError {
    fn from(e: rusqlite::Error) -> Self {
        DbError { message: e.to_string() }
    }
}
impl From<std::io::Error> for DbError {
    fn from(e: std::io::Error) -> Self {
        DbError { message: e.to_string() }
    }
}

type Result<T> = std::result::Result<T, DbError>;

pub fn open(path: &Path) -> Result<Connection> {
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir)?;
    }
    let conn = Connection::open(path)?;
    conn.busy_timeout(Duration::from_secs(5))?;
    conn.execute_batch(
        "PRAGMA journal_mode = WAL;
         PRAGMA synchronous = FULL;
         PRAGMA foreign_keys = ON;",
    )?;
    Ok(conn)
}

enum Param {
    Null,
    Int(i64),
    Real(f64),
    Text(String),
}

impl ToSql for Param {
    fn to_sql(&self) -> rusqlite::Result<rusqlite::types::ToSqlOutput<'_>> {
        use rusqlite::types::ToSqlOutput::Borrowed;
        Ok(match self {
            Param::Null => Borrowed(ValueRef::Null),
            Param::Int(i) => Borrowed(ValueRef::Integer(*i)),
            Param::Real(f) => Borrowed(ValueRef::Real(*f)),
            Param::Text(s) => Borrowed(ValueRef::Text(s.as_bytes())),
        })
    }
}

fn to_params(values: &[Value]) -> Result<Vec<Param>> {
    values
        .iter()
        .map(|v| match v {
            Value::Null => Ok(Param::Null),
            Value::Bool(b) => Ok(Param::Int(*b as i64)),
            Value::Number(n) => {
                if let Some(i) = n.as_i64() {
                    Ok(Param::Int(i))
                } else {
                    Ok(Param::Real(n.as_f64().unwrap_or(0.0)))
                }
            }
            Value::String(s) => Ok(Param::Text(s.clone())),
            _ => Err(DbError { message: "unsupported parameter type".into() }),
        })
        .collect()
}

fn value_of(v: ValueRef<'_>) -> Value {
    match v {
        ValueRef::Null => Value::Null,
        ValueRef::Integer(i) => Value::from(i),
        ValueRef::Real(f) => Value::from(f),
        ValueRef::Text(t) => Value::from(String::from_utf8_lossy(t).into_owned()),
        ValueRef::Blob(b) => Value::from(b.to_vec()),
    }
}

pub fn select(conn: &Connection, sql: &str, params: &[Value]) -> Result<Vec<Map<String, Value>>> {
    let params = to_params(params)?;
    let mut stmt = conn.prepare_cached(sql)?;
    let names: Vec<String> = stmt.column_names().iter().map(|s| s.to_string()).collect();
    let refs: Vec<&dyn ToSql> = params.iter().map(|p| p as &dyn ToSql).collect();
    let mut rows = stmt.query(refs.as_slice())?;
    let mut out = Vec::new();
    while let Some(row) = rows.next()? {
        let mut m = Map::with_capacity(names.len());
        for (i, name) in names.iter().enumerate() {
            m.insert(name.clone(), value_of(row.get_ref(i)?));
        }
        out.push(m);
    }
    Ok(out)
}

pub fn execute(conn: &Connection, sql: &str, params: &[Value]) -> Result<usize> {
    let params = to_params(params)?;
    let mut stmt = conn.prepare_cached(sql)?;
    let refs: Vec<&dyn ToSql> = params.iter().map(|p| p as &dyn ToSql).collect();
    Ok(stmt.execute(refs.as_slice())?)
}

/// Copies the live database to `dir/pos-<stamp>.db` with SQLite's online
/// backup API (safe while the app is writing), then deletes backups older
/// than `keep_days`.
pub fn backup(conn: &Connection, dir: &Path, stamp: &str, keep_days: u64) -> Result<PathBuf> {
    std::fs::create_dir_all(dir)?;
    let safe: String = stamp.chars().filter(|c| c.is_ascii_alphanumeric() || *c == '-').collect();
    let dest = dir.join(format!("pos-{safe}.db"));
    {
        let mut out = Connection::open(&dest)?;
        let b = rusqlite::backup::Backup::new(conn, &mut out)?;
        b.run_to_completion(256, Duration::from_millis(5), None)?;
    }
    let cutoff = SystemTime::now() - Duration::from_secs(keep_days * 86_400);
    for entry in std::fs::read_dir(dir)?.flatten() {
        let name = entry.file_name().to_string_lossy().into_owned();
        if !(name.starts_with("pos-") && name.ends_with(".db")) || entry.path() == dest {
            continue;
        }
        if let Ok(modified) = entry.metadata().and_then(|m| m.modified()) {
            if modified < cutoff {
                let _ = std::fs::remove_file(entry.path());
            }
        }
    }
    Ok(dest)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn roundtrip_and_transactions() {
        let dir = std::env::temp_dir().join(format!("pos-test-{}", std::process::id()));
        let conn = open(&dir.join("t.db")).unwrap();
        conn.execute_batch("CREATE TABLE t (id TEXT PRIMARY KEY, n INTEGER, x REAL)").unwrap();
        execute(&conn, "INSERT INTO t VALUES (?, ?, ?)", &[json!("a"), json!(42), json!(1.5)]).unwrap();
        conn.execute_batch("BEGIN IMMEDIATE").unwrap();
        execute(&conn, "INSERT INTO t VALUES (?, ?, ?)", &[json!("b"), json!(1), Value::Null]).unwrap();
        conn.execute_batch("ROLLBACK").unwrap();
        let rows = select(&conn, "SELECT * FROM t", &[]).unwrap();
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0]["n"], json!(42));
        assert_eq!(rows[0]["x"], json!(1.5));
        let dest = backup(&conn, &dir.join("backups"), "20261209-1200", 30).unwrap();
        assert!(dest.exists());
        let _ = std::fs::remove_dir_all(dir);
    }
}
