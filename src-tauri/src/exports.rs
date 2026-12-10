//! Saves exported reports (xlsx) under Documents/POS/Exports and reveals them.
use std::path::{Path, PathBuf};

/// Keeps a file name to letters of any script, digits, dot, dash, underscore and space.
pub fn clean_name(name: &str) -> String {
    let s: String = name
        .chars()
        .filter(|c| c.is_alphanumeric() || matches!(c, '.' | '-' | '_' | ' '))
        .collect();
    let s = s.trim().trim_start_matches('.').to_string();
    if s.is_empty() { "export.xlsx".into() } else { s.chars().take(100).collect() }
}

/// First free path: name.ext, name (2).ext, name (3).ext ...
pub fn free_path(dir: &Path, name: &str) -> PathBuf {
    let first = dir.join(name);
    if !first.exists() {
        return first;
    }
    let (stem, ext) = match name.rfind('.') {
        Some(i) if i > 0 => (&name[..i], &name[i..]),
        _ => (name, ""),
    };
    (2..)
        .map(|n| dir.join(format!("{stem} ({n}){ext}")))
        .find(|p| !p.exists())
        .expect("unbounded")
}

pub fn save(dir: &Path, name: &str, data: &[u8]) -> std::io::Result<PathBuf> {
    std::fs::create_dir_all(dir)?;
    let path = free_path(dir, &clean_name(name));
    std::fs::write(&path, data)?;
    Ok(path)
}

/// Opens the file manager with the file selected (Windows), or its folder elsewhere.
pub fn reveal(path: &Path) -> std::io::Result<()> {
    #[cfg(windows)]
    {
        std::process::Command::new("explorer").arg(format!("/select,{}", path.display())).spawn()?;
    }
    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open").arg("-R").arg(path).spawn()?;
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        let dir = path.parent().unwrap_or(path);
        std::process::Command::new("xdg-open").arg(dir).spawn()?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_and_collisions() {
        assert_eq!(clean_name("../../evil\\name.xlsx"), "evilname.xlsx");
        assert_eq!(clean_name("المبيعات-اليوم.xlsx"), "المبيعات-اليوم.xlsx");
        assert_eq!(clean_name("///"), "export.xlsx");
        let dir = std::env::temp_dir().join(format!("pos-export-test-{}", std::process::id()));
        let a = save(&dir, "r.xlsx", b"1").unwrap();
        let b = save(&dir, "r.xlsx", b"2").unwrap();
        assert!(a.ends_with("r.xlsx"));
        assert!(b.ends_with("r (2).xlsx"));
        std::fs::remove_dir_all(dir).ok();
    }
}
