//! Sends raw ESC/POS bytes to a thermal printer. The bytes (text, raster
//! images with Arabic already rendered, cut and drawer-kick commands) are
//! built in TypeScript (src/printing); this side only moves them.
//!
//! Targets:
//! - network: most Ethernet/Wi-Fi printers listen on TCP 9100
//! - windows: a printer installed in Windows (the usual USB setup), sent RAW
//!   through the spooler so the driver does not touch the bytes
//! - device: a serial or parallel port path such as COM3, LPT1 or /dev/usb/lp0

use serde::Deserialize;
use std::io::Write;
use std::net::{TcpStream, ToSocketAddrs};
use std::time::Duration;

#[derive(Debug, Deserialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum Target {
    Network { host: String, port: Option<u16> },
    Windows { name: String },
    Device { path: String },
}

pub fn send(target: &Target, data: &[u8]) -> Result<(), String> {
    match target {
        Target::Network { host, port } => {
            let addr = (host.as_str(), port.unwrap_or(9100))
                .to_socket_addrs()
                .map_err(|e| e.to_string())?
                .next()
                .ok_or("printer address not found")?;
            let mut s = TcpStream::connect_timeout(&addr, Duration::from_secs(3)).map_err(|e| e.to_string())?;
            s.set_write_timeout(Some(Duration::from_secs(10))).map_err(|e| e.to_string())?;
            s.write_all(data).map_err(|e| e.to_string())?;
            s.flush().map_err(|e| e.to_string())
        }
        Target::Device { path } => {
            let p = if cfg!(windows) && !path.starts_with(r"\\") { format!(r"\\.\{path}") } else { path.clone() };
            let mut f = std::fs::OpenOptions::new().write(true).open(&p).map_err(|e| e.to_string())?;
            f.write_all(data).map_err(|e| e.to_string())?;
            f.flush().map_err(|e| e.to_string())
        }
        Target::Windows { name } => windows_raw::send(name, data),
    }
}

pub fn list() -> Vec<String> {
    windows_raw::list()
}

#[cfg(windows)]
mod windows_raw {
    use std::os::windows::process::CommandExt;
    use std::ptr::{null, null_mut};
    use windows_sys::Win32::Foundation::HANDLE;
    use windows_sys::Win32::Graphics::Printing::{
        ClosePrinter, EndDocPrinter, EndPagePrinter, OpenPrinterW, StartDocPrinterW, StartPagePrinter, WritePrinter, DOC_INFO_1W,
    };

    fn wide(s: &str) -> Vec<u16> {
        s.encode_utf16().chain(std::iter::once(0)).collect()
    }

    pub fn send(name: &str, data: &[u8]) -> Result<(), String> {
        let wname = wide(name);
        let mut doc_name = wide("POS receipt");
        let mut datatype = wide("RAW");
        unsafe {
            let mut h: HANDLE = null_mut();
            if OpenPrinterW(wname.as_ptr(), &mut h, null()) == 0 {
                return Err(format!("cannot open printer \"{name}\""));
            }
            let info = DOC_INFO_1W { pDocName: doc_name.as_mut_ptr(), pOutputFile: null_mut(), pDatatype: datatype.as_mut_ptr() };
            let result = (|| {
                if StartDocPrinterW(h, 1, &info as *const DOC_INFO_1W as *const _) == 0 {
                    return Err("StartDocPrinter failed".to_string());
                }
                if StartPagePrinter(h) == 0 {
                    EndDocPrinter(h);
                    return Err("StartPagePrinter failed".to_string());
                }
                let mut written: u32 = 0;
                let ok = WritePrinter(h, data.as_ptr() as *const _, data.len() as u32, &mut written);
                EndPagePrinter(h);
                EndDocPrinter(h);
                if ok == 0 || written as usize != data.len() {
                    return Err("WritePrinter failed".to_string());
                }
                Ok(())
            })();
            ClosePrinter(h);
            result
        }
    }

    pub fn list() -> Vec<String> {
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        std::process::Command::new("powershell")
            .args(["-NoProfile", "-Command", "Get-Printer | Select-Object -ExpandProperty Name"])
            .creation_flags(CREATE_NO_WINDOW)
            .output()
            .map(|o| String::from_utf8_lossy(&o.stdout).lines().map(|l| l.trim().to_string()).filter(|l| !l.is_empty()).collect())
            .unwrap_or_default()
    }
}

#[cfg(not(windows))]
mod windows_raw {
    pub fn send(_name: &str, _data: &[u8]) -> Result<(), String> {
        Err("Windows printers are only available on Windows".into())
    }
    pub fn list() -> Vec<String> {
        Vec::new()
    }
}
