use dambo_core::DamboRuntime;
use std::path::{Path, PathBuf};

pub(crate) fn copy_to_clipboard(text: &str) {
    if let Ok(mut cb) = arboard::Clipboard::new() {
        let _ = cb.set_text(text.to_owned());
    }
}

pub(crate) fn normalize_os_path_str(path: &Path, is_windows: bool) -> String {
    let raw_in = path.to_string_lossy();
    let is_win_abs = is_windows
        && (raw_in.starts_with("\\\\")
            || matches!(raw_in.as_bytes(), [b'a'..=b'z' | b'A'..=b'Z', b':', ..]));

    let resolved = if path.as_os_str().is_empty() {
        std::env::current_dir().unwrap_or_else(|_| PathBuf::from("."))
    } else if path.is_relative() && !is_win_abs {
        std::env::current_dir().map_or_else(|_| path.to_path_buf(), |cwd| cwd.join(path))
    } else {
        path.to_path_buf()
    };

    let raw = dunce::canonicalize(&resolved)
        .unwrap_or(resolved)
        .to_string_lossy()
        .into_owned();

    if !is_windows {
        return raw;
    }
    let s = raw.replace('/', "\\");
    if let Some(rest) = s.strip_prefix("\\\\?\\UNC\\") {
        format!("\\\\{rest}")
    } else if let Some(rest) = s.strip_prefix("\\\\?\\") {
        rest.to_string()
    } else {
        s
    }
}

pub(crate) fn open_in_os(target: &str) {
    let _ = open::that_detached(target);
}

pub(crate) fn open_dir_in_os(dir: &Path) {
    let base = if dir.as_os_str().is_empty() {
        Path::new(".")
    } else {
        let _ = std::fs::create_dir_all(dir);
        dir
    };
    let target = normalize_os_path_str(base, cfg!(target_os = "windows"));
    let _ = open::that_detached(&target);
}

pub(crate) fn open_file_in_os(path: &Path) {
    let target = normalize_os_path_str(path, cfg!(target_os = "windows"));
    if open::that_detached(&target).is_err() {
        #[cfg(target_os = "macos")]
        let _ = std::process::Command::new("open")
            .args(["-t", &target])
            .spawn();
    }
}

pub(crate) fn open_config_file_in_os(runtime: &DamboRuntime) {
    if runtime.config_manager.path.exists() {
        open_file_in_os(&runtime.config_manager.path);
    } else {
        open_dir_in_os(&runtime.base_dir);
    }
}

pub(crate) fn show_fatal_startup_dialog(title: &str, message: &str) {
    let _ = rfd::MessageDialog::new()
        .set_level(rfd::MessageLevel::Error)
        .set_title(title)
        .set_description(message)
        .set_buttons(rfd::MessageButtons::Ok)
        .show();
}
