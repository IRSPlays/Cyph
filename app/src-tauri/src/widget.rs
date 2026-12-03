//! The companion window: a small frameless, transparent, always-on-top window that Cyph lives in while the main app is
//! minimized. It is a second webview of the same frontend (route `widget`), so it shares the Rust side (token, chat and
//! change-feed connections) with the main window.

#[cfg(desktop)]
use std::sync::atomic::{AtomicBool, Ordering};

use tauri::{AppHandle, Emitter, Manager, PhysicalPosition, WebviewWindow};
#[cfg(desktop)]
use tauri::{WebviewUrl, WebviewWindowBuilder};

pub const LABEL: &str = "widget";
/// The window never changes size (resizing a transparent window flashes it on Windows, whatever the page does): it is big
/// enough for the quick menu and the schedule card, the page sits in its bottom-right corner, and everything around what is
/// drawn lets the mouse through to the desktop (see `watch_cursor`).
#[cfg(desktop)]
const WIN_W: f64 = 760.0;
#[cfg(desktop)]
const WIN_H: f64 = 830.0;
/// What the page draws and wants the mouse for: [left, top, right, bottom] in CSS pixels from the window's top-left.
static HIT: std::sync::Mutex<Vec<[f64; 4]>> = std::sync::Mutex::new(Vec::new());
#[cfg(desktop)]
const MARGIN: i32 = 16; // logical pixels from the screen's work-area edge

#[cfg(desktop)]
static PLACED: AtomicBool = AtomicBool::new(false);

#[cfg(desktop)]
pub fn create(app: &AppHandle) -> tauri::Result<()> {
    let w = WebviewWindowBuilder::new(app, LABEL, WebviewUrl::App("index.html".into()))
        .title("Cyph")
        .inner_size(WIN_W, WIN_H)
        .decorations(false)
        .transparent(true)
        .background_color(tauri::window::Color(0, 0, 0, 0))
        .shadow(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .resizable(false)
        .visible(false)
        .focused(false)
        .build()?;
    // closing it (Alt+F4) only hides it: he comes back the next time the main window is minimized
    let hide = w.clone();
    w.on_window_event(move |ev| {
        if let tauri::WindowEvent::CloseRequested { api, .. } = ev {
            api.prevent_close();
            let _ = hide.hide();
        }
    });
    #[cfg(windows)]
    watch_cursor(app.clone());
    Ok(())
}

/// Over what the page draws the window takes the mouse; anywhere else in it the mouse goes through to whatever is underneath.
/// A transparent window cannot do that by itself, so the cursor is looked at ~30 times a second.
#[cfg(windows)]
fn watch_cursor(app: AppHandle) {
    #[repr(C)]
    struct Point {
        x: i32,
        y: i32,
    }
    unsafe extern "system" {
        fn GetCursorPos(p: *mut Point) -> i32;
    }
    std::thread::spawn(move || {
        let mut ignoring: Option<bool> = None;
        loop {
            std::thread::sleep(std::time::Duration::from_millis(30));
            let Some(w) = app.get_webview_window(LABEL) else { continue };
            if !w.is_visible().unwrap_or(false) {
                ignoring = None;
                continue;
            }
            let (Ok(p), Ok(k)) = (w.inner_position(), w.scale_factor()) else { continue };
            let mut pt = Point { x: 0, y: 0 };
            if unsafe { GetCursorPos(&mut pt) } == 0 {
                continue;
            }
            let (x, y) = ((pt.x - p.x) as f64 / k, (pt.y - p.y) as f64 / k);
            let inside = HIT.lock().map(|r| r.is_empty() || r.iter().any(|b| x >= b[0] && y >= b[1] && x <= b[2] && y <= b[3])).unwrap_or(true);
            if ignoring != Some(!inside) {
                if w.set_ignore_cursor_events(!inside).is_ok() {
                    ignoring = Some(!inside);
                    // a window that lets the mouse through never sees it leave: tell the page
                    let _ = w.emit("widget-cursor", inside);
                }
            }
        }
    });
}

/// The page reports where it draws things (its cards, avatar and menu) whenever that changes.
#[tauri::command]
pub fn widget_hit(rects: Vec<[f64; 4]>) {
    if let Ok(mut h) = HIT.lock() {
        *h = rects;
    }
}

fn window(app: &AppHandle) -> Option<WebviewWindow> {
    app.get_webview_window(LABEL)
}

/// Bottom-right corner of the primary monitor's work area (above the taskbar), the first time he appears.
#[cfg(desktop)]
fn place_first(app: &AppHandle, w: &WebviewWindow) {
    if PLACED.load(Ordering::SeqCst) {
        return;
    }
    let (Ok(Some(m)), Ok(size)) = (app.primary_monitor(), w.outer_size()) else { return };
    PLACED.store(true, Ordering::SeqCst);
    let wa = m.work_area();
    let k = m.scale_factor();
    let x = wa.position.x + wa.size.width as i32 - size.width as i32 - (MARGIN as f64 * k) as i32;
    let y = wa.position.y + wa.size.height as i32 - size.height as i32 - (MARGIN as f64 * k) as i32;
    let _ = w.set_position(PhysicalPosition::new(x, y));
}

#[cfg(desktop)]
pub fn show(app: &AppHandle) {
    if let Some(w) = window(app) {
        place_first(app, &w);
        // already up: do nothing (show + always-on-top again on every resize of the main window made him flicker)
        if !w.is_visible().unwrap_or(false) {
            let _ = w.show();
            let _ = w.set_always_on_top(true);
        }
    }
}

pub fn hide(app: &AppHandle) {
    if let Some(w) = window(app) {
        if w.is_visible().unwrap_or(true) {
            let _ = w.hide();
        }
    }
}

/// (The window used to follow the page's size; it is fixed now. Kept so an older page does not error.)
#[tauri::command]
pub fn widget_fit(_width: f64, _height: f64) {}

#[tauri::command]
pub fn widget_hide(app: AppHandle) {
    hide(&app);
}

/// Bring the main window back (and put the companion away); `route` is the page to open there.
#[tauri::command]
pub fn show_main(app: AppHandle, route: Option<String>) {
    if let Some(m) = app.get_webview_window("main") {
        #[cfg(desktop)]
        let _ = m.unminimize();
        let _ = m.show();
        let _ = m.set_focus();
        if let Some(r) = route {
            let _ = m.emit("navigate", r);
        }
    }
    hide(&app);
}

#[tauri::command]
pub fn quit_app(app: AppHandle) {
    app.exit(0);
}
