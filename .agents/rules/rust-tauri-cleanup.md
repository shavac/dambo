---
trigger: model_decision
description: "对 Rust + Tauri (v2) 项目执行代码清理、死代码移除、Clippy 修复、依赖精简或模块重构时加载此规则。"
---

# Rust + Tauri 代码清理规范

## 1. Tauri 边界保护（防误删红线）
- **IPC Commands**：所有带有 `#[tauri::command]` 的函数、以及 `tauri::generate_handler![...]` 中注册的接口，严禁仅因 Rust 侧无直接调用而判定为 `dead_code` 删除。如需确认是否废弃，必须全局搜索前端代码（`.ts` / `.js` / `.html`）中的 `invoke("...")` 字符串。
- **Event & Payload 结构体**：所有通过 `app.emit(...)` / `window.emit(...)` 发送、或通过 WebSocket / SSE 暴露给前端的数据结构，严禁随意删除或重命名 `#[derive(Serialize, Deserialize)]` 字段（除非确认前端未消费且同步更新前端）。
- **FFI / 条件编译**：保留带有 `#[cfg(target_os = "...")]` 的平台专属代码（如 Windows 托盘/窗口置顶、macOS 权限适配），不要在单一平台下将其误判为死代码。

## 2. 清理执行顺序（工具优先）
1. **自动修复与格式化**：
   - 运行 `cargo fmt --all`
   - 运行 `cargo clippy --workspace --all-targets --fix --allow-dirty --allow-staged`
2. **手动清理编译器残余警告**：
   - 检查 `cargo check --workspace --all-targets` 输出的 `dead_code`、`unused_imports`、`unused_variables`、`unused_mut`。
   - 清理历史遗留的、不再需要的 `#[allow(dead_code)]` 压制注解，暴露出真正的僵尸代码并移除。
   - 优先使用卫语句（Guard Clauses / `let ... else`）展平深层嵌套的 `if let` / `match`，移除冗余的 `.clone()` 和不必要的中间分配。
3. **依赖与 Cargo.toml 精简**：
   - 检查各 crate 的 `Cargo.toml`，移除未使用的 `dependencies`；收紧过宽的 `features`（避免开启未使用的 heavy features 拖慢编译或增大产物体积）。
   - 如果环境安装了 `cargo-machete` 或 `cargo-udeps`，优先运行它们定位幽灵依赖。

## 3. 前端与静态资源清理
- 检查前端目录（`src/` 或 `static/`）中未被引用的脚本、废弃样式表以及孤立的 `invoke` 调用。
- 移除调试遗留的 `console.log`（保留明确的 `console.error` / `console.warn`）和无意义的注释掉的旧代码块。

## 4. 强制验证闭环
每完成一个 crate 或模块的清理，必须依次执行以下检查并确保全部通过：
- `cargo clippy --workspace --all-targets -- -D warnings`（零警告通过）
- `cargo test --workspace`（全部单元测试与集成测试通过）
