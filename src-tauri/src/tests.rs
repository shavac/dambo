use crate::{i18n, os, overlay, panel, tray};
use dambo_core::model::RoomStateSnapshot;
use dambo_core::state::RoomHistoryEntry;
use std::collections::BTreeSet;
use std::path::Path;

#[test]
fn test_i18n_dictionaries_and_substitution() {
    let [zh_map, ja_map, en_map] = i18n::dicts();
    let (zh, ja, en): (BTreeSet<_>, BTreeSet<_>, BTreeSet<_>) = (
        zh_map.keys().collect(),
        ja_map.keys().collect(),
        en_map.keys().collect(),
    );
    assert_eq!(zh, ja, "zh-CN.json and ja.json key sets must match");
    assert_eq!(zh, en, "zh-CN.json and en.json key sets must match");
    assert!(!zh.is_empty());
    for (name, map) in [("zh-CN", zh_map), ("ja", ja_map), ("en", en_map)] {
        for (k, v) in map {
            assert!(!v.trim().is_empty(), "Locale {name} empty key '{k}'");
        }
    }

    for (loc, key, expected) in [
        (i18n::LOCALE_ZH_CN, "tray.plugin_menu", "插件"),
        (i18n::LOCALE_JA, "tray.plugin_menu", "プラグイン"),
        (i18n::LOCALE_EN, "tray.plugin_menu", "Plugins"),
        (i18n::LOCALE_EN, "missing.key", "missing.key"),
    ] {
        assert_eq!(i18n::t(loc, key), expected, "locale={loc}, key={key}");
    }
    for (loc, key, args, expected) in [
        (
            i18n::LOCALE_ZH_CN,
            "tray.tooltip_live",
            &[("room", "21452505(主播A)")][..],
            "Dambo · 21452505(主播A) · 直播中",
        ),
        (
            i18n::LOCALE_JA,
            "plugin.trigger_label",
            &[("count", "3")][..],
            "プラグイン (3)",
        ),
        (
            i18n::LOCALE_EN,
            "{a}-{a} {unknown} {nest {a}} {} {unclosed",
            &[("a", "{b}"), ("b", "NOPE")][..],
            "{b}-{b} {unknown} {nest {b}} {} {unclosed",
        ),
    ] {
        assert_eq!(
            i18n::t_fmt(loc, key, args),
            expected,
            "locale={loc}, key={key}"
        );
    }
}

#[test]
fn test_os_normalize_windows_paths() {
    for (input, expected) in [
        (
            r"C:\Users\demo\dambo\var/records",
            r"C:\Users\demo\dambo\var\records",
        ),
        (
            r"\\?\C:\Users\demo\dambo\var/logs",
            r"C:\Users\demo\dambo\var\logs",
        ),
        (
            r"\\?\UNC\server\share\var/records",
            r"\\server\share\var\records",
        ),
    ] {
        assert_eq!(
            os::normalize_os_path_str(Path::new(input), true),
            expected,
            "input={input}"
        );
    }
}

#[test]
fn test_tray_formatting_and_overlay_labels() {
    for (locale, (room_id, uname, title, connected, is_live), expected) in [
        (
            i18n::LOCALE_ZH_CN,
            (0, "", "", false, false),
            i18n::t(i18n::LOCALE_ZH_CN, "tray.tooltip_disconnected").to_string(),
        ),
        (
            i18n::LOCALE_EN,
            (0, "", "", false, false),
            i18n::t(i18n::LOCALE_EN, "tray.tooltip_disconnected").to_string(),
        ),
        (
            i18n::LOCALE_ZH_CN,
            (21452505, "", "", false, false),
            i18n::t_fmt(
                i18n::LOCALE_ZH_CN,
                "tray.tooltip_offline_room",
                &[("room", "21452505")],
            ),
        ),
        (
            i18n::LOCALE_EN,
            (21452505, "主播A", "杂谈", true, false),
            i18n::t_fmt(
                i18n::LOCALE_EN,
                "tray.tooltip_standby",
                &[("room", "21452505(主播A): 杂谈")],
            ),
        ),
        (
            i18n::LOCALE_ZH_CN,
            (21452505, "主播A", "", true, true),
            i18n::t_fmt(
                i18n::LOCALE_ZH_CN,
                "tray.tooltip_live",
                &[("room", "21452505(主播A)")],
            ),
        ),
    ] {
        let room = RoomStateSnapshot {
            room_id,
            room_uname: uname.into(),
            room_title: title.into(),
            is_live,
            connected,
            live_start_time: None,
            room_like_count: None,
        };
        assert_eq!(
            tray::format_tray_tooltip(locale, &room),
            expected,
            "locale={locale}, room_id={room_id}"
        );
    }

    for (uname, title, expected) in [
        ("", "", "1001"),
        ("Alice", "", "1001 (Alice)"),
        ("", "Chat", "1001: Chat"),
        ("Alice", "Chat", "1001 (Alice) - Chat"),
    ] {
        let entry = RoomHistoryEntry {
            room_id: 1001,
            uname: uname.into(),
            title: title.into(),
            last_used_at: 0,
        };
        assert_eq!(
            tray::format_history_menu_label(&entry),
            expected,
            "uname={uname}, title={title}"
        );
    }

    for (labels, exclude, expected) in [
        (&["main", "bili-qr-login"][..], None, false),
        (
            &["main", "plugin-overlay-transparent-danmu"][..],
            None,
            true,
        ),
        (
            &["main", "plugin-overlay-transparent-danmu"][..],
            Some("plugin-overlay-transparent-danmu"),
            false,
        ),
        (
            &[
                "main",
                "plugin-overlay-transparent-danmu",
                "plugin-overlay-list",
            ][..],
            Some("plugin-overlay-transparent-danmu"),
            true,
        ),
    ] {
        assert_eq!(
            tray::has_open_overlay_labels(labels.iter().copied(), exclude),
            expected,
            "labels={labels:?}, exclude={exclude:?}"
        );
    }
}

#[test]
fn test_panel_geometry_clamping_and_anchoring() {
    for (req, exp) in [
        (400.0, (520.0, 860.0)),
        (600.2, (601.0, 860.0)),
        (920.0, (920.0, 920.0)),
        (f64::NAN, (520.0, 860.0)),
    ] {
        assert_eq!(panel::compute_panel_width_bounds(req), exp, "req={req}");
    }
    for (req, min_w, exp) in [
        (480.0, 520.0, 520.0),
        (640.4, 520.0, 640.0),
        (640.6, 520.0, 641.0),
        (999.0, 520.0, 860.0),
        (600.0, 620.0, 620.0),
        (f64::NAN, 540.0, 540.0),
    ] {
        assert_eq!(
            panel::clamp_panel_width(req, min_w),
            exp,
            "req={req}, min_w={min_w}"
        );
    }
    for (req, base, exp) in [
        (32.0, 56.0, 56.0),
        (108.2, 56.0, 109.0),
        (500.0, 56.0, panel::PANEL_EXPANDED_HEIGHT),
        (f64::NAN, 56.0, 56.0),
        (32.0, 62.0, 62.0),
    ] {
        assert_eq!(
            panel::clamp_panel_height(req, base),
            exp,
            "req={req}, base={base}"
        );
    }
    for (base, exp) in [
        (40.0, (56.0, panel::PANEL_EXPANDED_HEIGHT)),
        (61.2, (62.0, panel::PANEL_EXPANDED_HEIGHT)),
    ] {
        assert_eq!(panel::compute_panel_height_bounds(base), exp, "base={base}");
    }
    for (req, exp) in [
        (90.0, panel::PANEL_MINI_MIN_WIDTH),
        (214.2, 215.0),
        (500.0, panel::PANEL_MINI_MAX_WIDTH),
        (f64::NAN, panel::PANEL_MINI_DEFAULT_WIDTH),
    ] {
        assert_eq!(panel::clamp_mini_width(req), exp, "mini req={req}");
    }
    for (wx, tw, mx, mw, exp) in [
        (200, 580, 0, 1920, 200),
        (1650, 580, 0, 1920, 1340),
        (-200, 580, -1920, 1920, -580),
        (-2000, 580, -1920, 1920, -1920),
    ] {
        assert_eq!(
            panel::clamp_expanded_x_to_monitor(wx, tw, mx, mw),
            exp,
            "wx={wx}, mx={mx}"
        );
    }
    for (cx, cw, tw, mon, exp) in [
        (1000, 580, 220, Some((0, 1920)), 1360),
        (1360, 220, 580, Some((0, 1920)), 1000),
        (1360, 220, 250, Some((0, 1920)), 1330),
        (40, 220, 580, Some((0, 1920)), 0),
        (-700, 580, 220, Some((-1920, 1920)), -340),
        (-1880, 220, 580, Some((-1920, 1920)), -1920),
    ] {
        assert_eq!(
            panel::compute_right_anchored_x(cx, cw, tw, mon),
            exp,
            "cx={cx}, cw={cw}, tw={tw}"
        );
    }
}

#[test]
fn test_overlay_labels_control_script_and_hotzones() {
    assert_eq!(
        overlay::plugin_overlay_label("transparent-danmu"),
        "plugin-overlay-transparent-danmu"
    );
    assert_eq!(
        overlay::plugin_overlay_label_for_scene("canvas", Some(5)),
        "plugin-overlay-canvas--scene-5"
    );
    assert_eq!(
        overlay::plugin_overlay_label_for_scene("canvas", Some(0)),
        "plugin-overlay-canvas"
    );
    for (label, expected) in [
        ("plugin-overlay-scoreboard", Some(("scoreboard", None))),
        ("plugin-overlay-canvas--scene-5", Some(("canvas", Some(5)))),
        (
            "plugin-overlay-canvas--scene-0",
            Some(("canvas--scene-0", None)),
        ),
        ("plugin-overlay-", None),
        ("main", None),
    ] {
        assert_eq!(
            overlay::parse_overlay_label(label),
            expected,
            "label={label}"
        );
    }

    let zh_script =
        overlay::build_overlay_control_script(i18n::LOCALE_ZH_CN, "透明弹幕", "杂谈", "#38bdf8");
    for needle in [
        "window.self !== window.top",
        "dambo-overlay-host",
        "attachShadow",
        "plugin:window|start_dragging",
        "plugin:window|start_resize_dragging",
        "plugin:window|outer_position",
        "plugin:window|scale_factor",
        "plugin:window|set_position",
        "plugin:window|close",
        "plugin:dambo-overlay|get_overlay_state",
        "plugin:dambo-overlay|set_always_on_top",
        "plugin:dambo-overlay|set_passthrough",
        "plugin:dambo-overlay|open_manage",
        "plugin:dambo-overlay|set_interacting",
        "plugin:dambo-overlay|get_overlay_meta",
        "touch-action: none;",
        "setPointerCapture",
        "dambo-topbar",
        "dambo-pin-btn",
        "dambo-passthrough-btn",
        "dambo-settings-btn",
        "dambo-close-btn",
        "dambo-hotzone",
        "dambo-overlay-meta",
        "rotate(45deg)",
        "Escape",
        "透明弹幕",
        "杂谈",
        "拖动窗口",
        "插件设置",
        "置顶窗口",
        "取消置顶",
        "开启鼠标穿透",
        "关闭鼠标穿透",
        "关闭窗口 (Esc)",
    ] {
        assert!(
            zh_script.contains(needle),
            "Missing '{needle}' in zh script"
        );
    }
    assert!(!zh_script.contains("dambo-drag-btn"));
    let pos = [
        "id=\"dambo-pin-btn\"",
        "id=\"dambo-passthrough-btn\"",
        "id=\"dambo-settings-btn\"",
        "id=\"dambo-close-btn\"",
    ]
    .map(|id| zh_script.find(id).unwrap());
    assert!(pos.windows(2).all(|w| w[0] < w[1]));

    let ja_script =
        overlay::build_overlay_control_script(i18n::LOCALE_JA, "透過弾幕", "雑談", "#38bdf8");
    for needle in [
        "ウィンドウをドラッグ",
        "プラグイン設定",
        "常に手前に表示",
        "最前面表示を解除",
        "マウス透過をオン",
        "マウス透過をオフ",
        "ウィンドウを閉じる (Esc)",
    ] {
        assert!(
            ja_script.contains(needle),
            "Missing '{needle}' in ja script"
        );
    }

    let (w, h) = (420.0, 720.0);
    for (x, y, hot, top) in [
        (210.0, 360.0, false, false),
        (210.0, 24.0, true, true),
        (24.0, 24.0, true, true),
        (68.0, 32.0, true, true),
        (w - 24.0, 24.0, true, true),
        (w - 68.0, 32.0, true, true),
        (
            210.0,
            overlay::hotzone::OVERLAY_TOP_HOTZONE_HEIGHT + 2.0,
            false,
            false,
        ),
        (-1.0, 10.0, false, false),
        (w + 1.0, 10.0, false, false),
        (210.0, 4.0, true, true),
        (210.0, h - 4.0, true, false),
        (4.0, 360.0, true, false),
        (w - 4.0, 360.0, true, false),
        (w - 3.0, h - 3.0, true, false),
    ] {
        let hit = overlay::hotzone::evaluate_overlay_hotzone(x, y, w, h);
        assert_eq!(
            (hit.in_hotzone, hit.in_top_bar),
            (hot, top),
            "point=({x},{y})"
        );
    }
    for (cursor, c_scale, bounds, mixed_dpi) in [
        (
            (3240.0, 60.0),
            2.0,
            overlay::hotzone::OverlayBounds {
                outer_x: 1600,
                outer_y: 10,
                inner_w: 420,
                inner_h: 720,
                scale: 1.0,
            },
            true,
        ),
        (
            (180.0, 180.0),
            1.0,
            overlay::hotzone::OverlayBounds {
                outer_x: 150,
                outer_y: 150,
                inner_w: 630,
                inner_h: 1080,
                scale: 1.5,
            },
            false,
        ),
    ] {
        let (lx, ly, lw, lh) = overlay::hotzone::compute_overlay_local_logical_point(
            cursor, c_scale, bounds, mixed_dpi,
        );
        assert!(
            (lx - 20.0).abs() < 1e-6 && (ly - 20.0).abs() < 1e-6,
            "cursor={cursor:?}"
        );
        assert!(
            (lw - 420.0).abs() < 1e-6 && (lh - 720.0).abs() < 1e-6,
            "cursor={cursor:?}"
        );
        assert!(overlay::hotzone::evaluate_overlay_hotzone(lx, ly, lw, lh).in_hotzone);
    }
}

#[test]
fn test_window_bounds_multi_monitor_and_offscreen_protection() {
    use crate::window_bounds::{MonitorRect, sanitize_and_clamp_bounds};
    use dambo_core::state::WindowBounds;

    let primary = MonitorRect {
        x: 0,
        y: 0,
        width: 1920,
        height: 1040,
    };
    let secondary = MonitorRect {
        x: 1920,
        y: 0,
        width: 1920,
        height: 1040,
    };

    // 1. Secondary monitor present -> stays clamped cleanly inside secondary monitor
    let on_sec = sanitize_and_clamp_bounds(
        WindowBounds {
            x: 3600,
            y: 100,
            width: 500,
            height: 700,
        },
        (260, 220),
        None,
        (420, 720),
        &[primary, secondary],
        Some(primary),
    );
    assert_eq!(on_sec.x, 1920 + 1920 - 500);
    assert_eq!(on_sec.y, 100);
    assert_eq!((on_sec.width, on_sec.height), (500, 700));

    // 2. Secondary monitor unplugged -> falls back to safe default centered inside primary
    let unplugged = sanitize_and_clamp_bounds(
        WindowBounds {
            x: 2400,
            y: 100,
            width: 500,
            height: 700,
        },
        (260, 220),
        None,
        (420, 720),
        &[primary],
        Some(primary),
    );
    assert_eq!((unplugged.width, unplugged.height), (420, 720));
    assert_eq!(unplugged.x, (1920 - 420) / 2);
    assert_eq!(unplugged.y, (1040 - 720) / 2);

    // 3. Oversized window after resolution shrink -> clamped to monitor work area
    let small_mon = MonitorRect {
        x: 0,
        y: 40,
        width: 800,
        height: 600,
    };
    let shrunk = sanitize_and_clamp_bounds(
        WindowBounds {
            x: 100,
            y: 60,
            width: 1200,
            height: 900,
        },
        (260, 220),
        None,
        (420, 720),
        &[small_mon],
        Some(small_mon),
    );
    assert_eq!(
        shrunk,
        WindowBounds {
            x: 0,
            y: 40,
            width: 800,
            height: 600,
        }
    );
}
