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
use serde::Deserialize;
use std::sync::{Condvar, Mutex};
use std::time::{Duration, Instant, SystemTime};

/// The connection plus who holds the open transaction, if anyone. With several
/// tills on the network every caller (this till is "local", each paired till
/// its own id) runs through `DbState::run`, so a transaction from one till is
/// never interleaved with statements from another.
pub struct Shared {
    pub conn: Connection,
    owner: Option<(String, Instant)>,
}

pub struct DbState {
    pub inner: Mutex<Shared>,
    cv: Condvar,
    pub path: PathBuf,
}

/// A transaction idle this long is abandoned (its till crashed or lost the network).
const STALE: Duration = Duration::from_secs(10);
/// How long a statement waits for another till's transaction before giving up.
const WAIT: Duration = Duration::from_secs(15);

#[derive(Debug, Deserialize, Serialize, Clone)]
#[serde(tag = "op", rename_all = "snake_case")]
pub enum Op {
    Select { sql: String, params: Vec<Value> },
    Execute { sql: String, params: Vec<Value> },
    Batch { sql: String },
    Begin,
    Commit,
    Rollback,
    Reset,
}

impl DbState {
    pub fn new(conn: Connection, path: PathBuf) -> Self {
        DbState { inner: Mutex::new(Shared { conn, owner: None }), cv: Condvar::new(), path }
    }

    pub fn lock(&self) -> Result<std::sync::MutexGuard<'_, Shared>> {
        self.inner.lock().map_err(|_| DbError { message: "database lock poisoned".into() })
    }

    /// Runs one operation for `who`, waiting while another caller holds a transaction.
    pub fn run(&self, who: &str, op: Op) -> Result<Value> {
        let deadline = Instant::now() + WAIT;
        let mut g = self.lock()?;
        loop {
            let other = match &g.owner {
                Some((id, since)) if id != who => Some(*since),
                _ => None,
            };
            let Some(since) = other else { break };
            if since.elapsed() >= STALE {
                if !g.conn.is_autocommit() {
                    g.conn.execute_batch("ROLLBACK")?;
                }
                g.owner = None;
                self.cv.notify_all();
                break;
            }
            let now = Instant::now();
            if now >= deadline {
                return Err(DbError { message: "till_busy".into() });
            }
            let wait = (deadline - now).min(STALE.saturating_sub(since.elapsed()) + Duration::from_millis(50));
            g = self.cv.wait_timeout(g, wait).map_err(|_| DbError { message: "database lock poisoned".into() })?.0;
        }
        let mine = g.owner.as_ref().is_some_and(|(id, _)| id == who);
        if mine {
            g.owner = Some((who.to_string(), Instant::now()));
        }
        let out = match op {
            Op::Select { sql, params } => Value::from(select(&g.conn, &sql, &params)?.into_iter().map(Value::Object).collect::<Vec<_>>()),
            Op::Execute { sql, params } => {
                let changes = execute(&g.conn, &sql, &params)?;
                let mut m = Map::new();
                m.insert("changes".into(), Value::from(changes));
                Value::Object(m)
            }
            Op::Batch { sql } => {
                g.conn.execute_batch(&sql)?;
                Value::Null
            }
            Op::Begin => {
                g.conn.execute_batch("BEGIN IMMEDIATE")?;
                g.owner = Some((who.to_string(), Instant::now()));
                Value::Null
            }
            Op::Commit => {
                let r = g.conn.execute_batch("COMMIT");
                if r.is_ok() || g.conn.is_autocommit() {
                    g.owner = None;
                    self.cv.notify_all();
                }
                r?;
                Value::Null
            }
            Op::Rollback | Op::Reset => {
                // Reset is sent when a till's UI (re)loads: drop only what that till left open.
                if (mine || g.owner.is_none()) && !g.conn.is_autocommit() {
                    g.conn.execute_batch("ROLLBACK")?;
                }
                if mine {
                    g.owner = None;
                    self.cv.notify_all();
                }
                Value::Null
            }
        };
        Ok(out)
    }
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
    // A sale runs about forty different statements: keep them all ready (rusqlite keeps 16).
    conn.set_prepared_statement_cache_capacity(256);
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

/// Every backup of the last two days is kept, then the last one of each day.
const KEEP_ALL: Duration = Duration::from_secs(2 * 86_400);

/// Copies the live database at `src` to `dir/pos-<stamp>.db` with SQLite's
/// online backup API, then clears out old backups. It reads through a
/// connection of its own, so the tills keep selling while a big file is copied.
pub fn backup(src: &Path, dir: &Path, stamp: &str, keep_days: u64) -> Result<PathBuf> {
    std::fs::create_dir_all(dir)?;
    let safe: String = stamp.chars().filter(|c| c.is_ascii_alphanumeric() || *c == '-').collect();
    let dest = dir.join(format!("pos-{safe}.db"));
    // Written under another name first: a copy cut short is never taken for a backup.
    let part = dir.join(format!("pos-{safe}.part"));
    let copied = (|| -> Result<()> {
        let from = Connection::open(src)?;
        from.busy_timeout(Duration::from_secs(5))?;
        let mut out = Connection::open(&part)?;
        // One step: a single snapshot, whatever is sold meanwhile.
        rusqlite::backup::Backup::new(&from, &mut out)?.run_to_completion(i32::MAX, Duration::from_millis(50), None)?;
        Ok(())
    })();
    if let Err(e) = copied.and_then(|_| Ok(std::fs::rename(&part, &dest)?)) {
        let _ = std::fs::remove_file(&part);
        return Err(e);
    }
    let mut files = Vec::new();
    for entry in std::fs::read_dir(dir)?.flatten() {
        let name = entry.file_name().to_string_lossy().into_owned();
        if !(name.starts_with("pos-") && name.ends_with(".db")) || entry.path() == dest {
            continue;
        }
        if let Ok(modified) = entry.metadata().and_then(|m| m.modified()) {
            files.push((name, modified));
        }
    }
    for name in expired(files, SystemTime::now(), keep_days) {
        let _ = std::fs::remove_file(dir.join(name));
    }
    Ok(dest)
}

/// Which backups can go: older than `keep_days`, or replaced by a later one of
/// the same day (`pos-20261209-1200.db`: the day is in the name). A shop with
/// years of sales has a file of hundreds of megabytes; one copy per hour for a
/// month would fill its disk.
fn expired(mut files: Vec<(String, SystemTime)>, now: SystemTime, keep_days: u64) -> Vec<String> {
    files.sort_by(|a, b| b.0.cmp(&a.0));
    let mut days = std::collections::HashSet::new();
    files
        .into_iter()
        .filter(|(name, modified)| {
            let age = now.duration_since(*modified).unwrap_or_default();
            let last_of_day = days.insert(name.chars().take(12).collect::<String>());
            age > Duration::from_secs(keep_days * 86_400) || (age > KEEP_ALL && !last_of_day)
        })
        .map(|(name, _)| name)
        .collect()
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
        let dest = backup(&dir.join("t.db"), &dir.join("backups"), "20261209-1200", 30).unwrap();
        assert_eq!(std::fs::read_dir(dir.join("backups")).unwrap().count(), 1);
        let copy = Connection::open(&dest).unwrap();
        assert_eq!(select(&copy, "SELECT * FROM t", &[]).unwrap().len(), 1);
        drop(copy);
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn a_backup_does_not_wait_for_an_open_sale() {
        let dir = std::env::temp_dir().join(format!("pos-test-live-{}", std::process::id()));
        let conn = open(&dir.join("t.db")).unwrap();
        conn.execute_batch("CREATE TABLE t (n INTEGER); INSERT INTO t VALUES (1); BEGIN IMMEDIATE; INSERT INTO t VALUES (2);").unwrap();
        let dest = backup(&dir.join("t.db"), &dir.join("backups"), "20261209-1300", 30).unwrap();
        conn.execute_batch("COMMIT").unwrap();
        let copy = Connection::open(dest).unwrap();
        assert_eq!(select(&copy, "SELECT n FROM t", &[]).unwrap().len(), 1); // the sale being written is not in it
        drop(copy);
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn old_backups_thin_out_to_one_a_day() {
        let now = SystemTime::now();
        let f = |name: &str, days: u64| (name.to_string(), now - Duration::from_secs(days * 86_400 + 60));
        let mut gone = expired(
            vec![f("pos-20261231-090000.db", 0), f("pos-20261231-100000.db", 0), f("pos-20261220-090000.db", 11), f("pos-20261220-200000.db", 11), f("pos-20261220-130000.db", 11), f("pos-20261101-200000.db", 60)],
            now,
            30,
        );
        gone.sort();
        assert_eq!(gone, ["pos-20261101-200000.db", "pos-20261220-090000.db", "pos-20261220-130000.db"]);
    }

    #[test]
    fn gate_keeps_tills_out_of_each_others_transactions() {
        use std::sync::Arc;
        let dir = std::env::temp_dir().join(format!("pos-gate-{}", std::process::id()));
        let conn = open(&dir.join("g.db")).unwrap();
        conn.execute_batch("CREATE TABLE t (n INTEGER)").unwrap();
        let st = Arc::new(DbState::new(conn, dir.join("g.db")));
        st.run("a", Op::Begin).unwrap();
        st.run("a", Op::Execute { sql: "INSERT INTO t VALUES (1)".into(), params: vec![] }).unwrap();
        let st2 = st.clone();
        let reader = std::thread::spawn(move || {
            let t0 = Instant::now();
            let v = st2.run("b", Op::Select { sql: "SELECT COUNT(*) AS c FROM t".into(), params: vec![] }).unwrap();
            (v[0]["c"].clone(), t0.elapsed())
        });
        std::thread::sleep(Duration::from_millis(200));
        st.run("a", Op::Execute { sql: "INSERT INTO t VALUES (2)".into(), params: vec![] }).unwrap();
        st.run("a", Op::Commit).unwrap();
        let (count, waited) = reader.join().unwrap();
        assert_eq!(count, json!(2), "b must not see a half-done transaction");
        assert!(waited >= Duration::from_millis(150));
        // A reset from another till leaves a's transaction alone; a's own reset rolls it back.
        st.run("a", Op::Begin).unwrap();
        st.run("a", Op::Execute { sql: "INSERT INTO t VALUES (3)".into(), params: vec![] }).unwrap();
        st.run("a", Op::Reset).unwrap();
        let v = st.run("b", Op::Select { sql: "SELECT COUNT(*) AS c FROM t".into(), params: vec![] }).unwrap();
        assert_eq!(v[0]["c"], json!(2));
        let _ = std::fs::remove_dir_all(dir);
    }
}
