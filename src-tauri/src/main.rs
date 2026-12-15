#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use clap::Parser;
use std::path::Path;

#[derive(Parser, Debug)]
#[command(
    name = "dambo-ui",
    author = "kshava",
    version,
    about = "Dambo Danmaku & Event Controller"
)]
struct Args {
    #[arg(short, long, default_value = "etc/config.toml")]
    pub config: String,
}

fn resolve_config_path(raw: &str) -> String {
    let raw_path = Path::new(raw);
    if raw_path.is_absolute() || raw_path.exists() {
        return raw.into();
    }
    let exe_path = std::env::current_exe().ok();
    let exe_candidates = exe_path
        .iter()
        .flat_map(|p| p.ancestors().skip(1).take(6))
        .flat_map(|d| [d.join("Resources").join(raw), d.join(raw)]);
    let repo_candidate = Path::new(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .map(|r| r.join(raw));
    exe_candidates
        .chain(repo_candidate)
        .find(|p| p.exists())
        .map_or_else(|| raw.into(), |p| p.to_string_lossy().into_owned())
}

fn main() {
    let args = Args::parse_from(std::env::args().filter(|a| !a.starts_with("-psn_")));
    dambo_ui::run(&resolve_config_path(&args.config));
}
