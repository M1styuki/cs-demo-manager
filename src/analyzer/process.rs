//! The temporary analyzer belongs to TAKE. Attach the child to a Windows job
//! *at creation* so even an abrupt exit cannot leave it holding the Demo open.
//! HLAE, CS2 and external encoders never enter this job.
use super::*;
use std::{
    ffi::{OsStr, OsString},
    io,
    mem::size_of,
    os::windows::{
        ffi::OsStrExt,
        io::{AsRawHandle, FromRawHandle, OwnedHandle},
    },
    ptr::{null, null_mut},
};
use windows_sys::Win32::{
    Foundation::{HANDLE, WAIT_OBJECT_0, WAIT_TIMEOUT},
    System::{JobObjects::*, Threading::*},
};

fn wide(text: &OsStr) -> Result<Vec<u16>> {
    let mut z: Vec<u16> = text.encode_wide().collect();
    ensure!(!z.contains(&0), "无效路径");
    z.push(0);
    Ok(z)
}
// CSDA spools positions via the Windows temporary directory before exporting
// the CSVs. Keep those files under the same owner marker as the rest of this
// parse, without ever changing TAKE's process-wide environment.
fn child_environment(folder: &Path) -> Result<Vec<u16>> {
    let system = std::env::var_os("SystemRoot").context("找不到 Windows 目录")?;
    let mut entries = Vec::new();
    let tmp = folder.as_os_str();
    for (key, value) in [
        ("SystemRoot", system.as_os_str()),
        ("TEMP", tmp),
        ("TMP", tmp),
        ("TMPDIR", tmp),
        ("windir", system.as_os_str()),
    ] {
        let mut entry = OsString::from(key);
        entry.push("=");
        entry.push(value);
        entries.extend(wide(&entry)?);
    }
    entries.push(0); // A second NUL terminates the UTF-16 environment block.
    Ok(entries)
}

fn quoted(line: &mut OsString, arg: &OsStr) -> Result<()> {
    // Only paths to regular files and our private directory are accepted.
    // Never start a command interpreter.
    ensure!(!arg.encode_wide().any(|c| c == 34), "无效参数");
    if !line.is_empty() {
        line.push(" ")
    }
    line.push("\"");
    line.push(arg);
    for _ in 0..arg
        .encode_wide()
        .collect::<Vec<_>>()
        .iter()
        .rev()
        .take_while(|&&v| v == 92)
        .count()
    {
        line.push("\\")
    }
    line.push("\"");
    Ok(())
}
struct Attributes(LPPROC_THREAD_ATTRIBUTE_LIST);
impl Drop for Attributes {
    fn drop(&mut self) {
        unsafe { DeleteProcThreadAttributeList(self.0) }
    }
}
fn win(ok: i32) -> io::Result<()> {
    if ok == 0 {
        Err(io::Error::last_os_error())
    } else {
        Ok(())
    }
}
pub(super) fn run(exe: &Path, folder: &Path, demo: &Demo, stop: &AtomicBool) -> Result<()> {
    let mut cmd = OsString::new();
    for arg in [
        exe.as_os_str(),
        OsStr::new("-demo-path"),
        demo.path.as_os_str(),
        OsStr::new("-format"),
        OsStr::new("csdm"),
        OsStr::new("-positions"),
        OsStr::new("-output"),
        folder.as_os_str(),
    ] {
        quoted(&mut cmd, arg)?;
    }
    if let Some(source) = demo.source {
        quoted(&mut cmd, OsStr::new("-source"))?;
        quoted(&mut cmd, OsStr::new(source))?;
    }
    let app = wide(exe.as_os_str())?;
    let cwd = wide(folder.as_os_str())?;
    let environment = child_environment(folder)?;
    let mut line = wide(&cmd)?;
    ensure!(!stop.load(Ordering::Acquire), "已取消解析");
    // SAFETY: all pointers into stack values and owned UTF-16 storage remain
    // valid until CreateProcessW returns. No handle is inheritable. The job
    // handle lives for the entire wait, including cancellation and errors.
    unsafe {
        let raw = CreateJobObjectW(null(), null());
        if raw.is_null() {
            return Err(io::Error::last_os_error().into());
        }
        let job = OwnedHandle::from_raw_handle(raw);
        let mut limits = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
        limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
        win(SetInformationJobObject(
            job.as_raw_handle(),
            JobObjectExtendedLimitInformation,
            (&limits as *const JOBOBJECT_EXTENDED_LIMIT_INFORMATION).cast(),
            size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32,
        ))?;
        let mut bytes = 0;
        InitializeProcThreadAttributeList(null_mut(), 1, 0, &mut bytes);
        if bytes == 0 {
            return Err(io::Error::last_os_error().into());
        }
        let mut buffer = vec![0usize; bytes.div_ceil(size_of::<usize>())];
        let list = buffer.as_mut_ptr().cast();
        win(InitializeProcThreadAttributeList(list, 1, 0, &mut bytes))?;
        let attributes = Attributes(list);
        win(UpdateProcThreadAttribute(
            attributes.0,
            0,
            PROC_THREAD_ATTRIBUTE_JOB_LIST as usize,
            (&raw as *const HANDLE).cast(),
            size_of::<HANDLE>(),
            null_mut(),
            null(),
        ))?;
        let mut startup = STARTUPINFOEXW::default();
        startup.StartupInfo.cb = size_of::<STARTUPINFOEXW>() as u32;
        startup.lpAttributeList = attributes.0;
        let mut process = PROCESS_INFORMATION::default();
        win(CreateProcessW(
            app.as_ptr(),
            line.as_mut_ptr(),
            null(),
            null(),
            0,
            CREATE_NO_WINDOW | EXTENDED_STARTUPINFO_PRESENT | CREATE_UNICODE_ENVIRONMENT,
            environment.as_ptr().cast(),
            cwd.as_ptr(),
            &startup.StartupInfo,
            &mut process,
        ))?;
        drop(OwnedHandle::from_raw_handle(process.hThread));
        let child = OwnedHandle::from_raw_handle(process.hProcess);
        loop {
            match WaitForSingleObject(child.as_raw_handle(), 45) {
                WAIT_TIMEOUT if !stop.load(Ordering::Acquire) => continue,
                WAIT_TIMEOUT => {
                    drop(job);
                    WaitForSingleObject(child.as_raw_handle(), 5000);
                    bail!("已取消解析")
                }
                WAIT_OBJECT_0 => {
                    let mut status = 0;
                    win(GetExitCodeProcess(child.as_raw_handle(), &mut status))?;
                    ensure!(status == 0, "无法解析这份 Demo，请确认文件完整");
                    return Ok(());
                }
                _ => return Err(io::Error::last_os_error().into()),
            }
        }
    }
}
