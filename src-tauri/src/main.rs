#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use clap::Parser;
use std::path::Path;

#[derive(Parser, Debug)]
#[command(name = "dambo-ui")]
#[command(author = "kshava", version, about = "Dambo Danmaku & Event Controller")]
struct Args {
    #[arg(short, long, default_value = "etc/config.toml")]
    pub config: String,
}

fn resolve_config_path(raw: &str) -> String {
    let raw_path = Path::new(raw);
    if raw_path.is_absolute() || raw_path.exists() {
        return raw.to_string();
    }

    let exe_path = std::env::current_exe().ok();
    let exe_candidates = exe_path
        .iter()
        .flat_map(|p| p.ancestors().skip(1).take(6))
        .flat_map(|dir| [dir.join("Resources").join(raw), dir.join(raw)]);
    let repo_candidate = Path::new(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .map(|root| root.join(raw));

    exe_candidates
        .chain(repo_candidate)
        .find(|p| p.exists())
        .map_or_else(|| raw.to_string(), |p| p.to_string_lossy().into_owned())
}

fn main() {
    let args = Args::parse_from(std::env::args().filter(|a| !a.starts_with("-psn_")));
    dambo_ui::run(&resolve_config_path(&args.config));
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_resolve_config_path_from_non_repo_cwd() {
        struct CwdGuard(std::path::PathBuf);
        impl Drop for CwdGuard {
            fn drop(&mut self) {
                let _ = std::env::set_current_dir(&self.0);
            }
        }

        let _cwd_guard = CwdGuard(std::env::current_dir().unwrap());
        std::env::set_current_dir(std::env::temp_dir()).unwrap();

        let resolved = resolve_config_path("etc/config.sample.toml");
        assert!(
            Path::new(&resolved).exists(),
            "Expected resolved config path {resolved:?} to exist"
        );
    }
}
