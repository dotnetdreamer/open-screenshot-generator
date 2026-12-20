//! Where the windows are, and which of them belong to the main one.
//!
//! Two jobs, both of them about a desk with more than one screen on it.
//!
//! **The editor reopens where you left it.** A Tauri window declared in
//! tauri.conf.json is centred on the primary display every launch, which on a
//! two-display desk means dragging the app across every morning. So the main
//! window's geometry is kept in the app config dir and put back in `setup`,
//! before the window is ever shown (it is `"visible": false` until splash.rs
//! hands over, see splash.rs), so the restore is invisible rather than a jump.
//! A saved position is only honoured while some display still overlaps it: a
//! laptop that was docked to two screens yesterday has one today, and a window
//! restored onto a display that is no longer there is a window nobody can
//! reach.
//!
//! The size is kept with the scale factor it was measured at, so a window
//! closed on a standard monitor reopens at the same size on a Retina screen
//! instead of at half of it, and never below its minimum. A window that lies
//! wholly on the displays there are now reopens exactly where it was, across
//! two of them if that is where it was left. If part of it would be off every
//! display, it moves onto the display that has most of it, and gets smaller if
//! it doesn't fit there. A maximized window gets its own rectangle back first,
//! so it is maximized on its own display and unmaximizes to the size it had.
//! The state is written when the window closes and again when the app quits,
//! because Cmd+Q on macOS ends the app without closing the window first.
//!
//! **Panel windows do not outlive the editor.** A detached panel (label
//! `panel-<group>`, opened from the frontend, see src/lib/panels/windows.ts) is
//! a view of the main window's state and has nothing to show without it. It
//! also keeps the process alive: Tauri exits when the last window closes, so an
//! orphan panel window is an app the user cannot quit from the taskbar. Closing
//! them with `main` is not a nicety.

use std::fs;
use std::path::PathBuf;
use std::sync::Mutex;

use serde::{Deserialize, Serialize};
use tauri::{
    AppHandle, LogicalPosition, LogicalSize, Manager, PhysicalPosition, PhysicalSize, Position, Runtime,
    WindowEvent,
};

const MAIN_LABEL: &str = "main";
/// Every detached panel window's label starts with this. Matches the glob in
/// capabilities/panels.json and `panelWindowLabel` on the frontend.
const PANEL_PREFIX: &str = "panel-";
const STATE_FILE: &str = "window-state.json";

/// Windows reports a minimized window at (-32000, -32000). Anything out here is
/// a placeholder, not a position worth remembering.
const MINIMIZED_SENTINEL: i32 = -30000;

/// How much of the title bar has to stay on a display for the window to be
/// reachable with a mouse, in logical pixels.
const GRAB_MARGIN: f64 = 80.0;

/// How far below the window's top edge the title bar is looked for, in logical
/// pixels: about the middle of a macOS or Windows title bar.
const TITLE_BAR_PROBE: f64 = 20.0;

/// Room for rounding, in logical pixels, when a size is held against the
/// minimum. Pixels divided by a scale such as 1.25 can land a fraction under
/// the minimum the window was dragged to.
const SIZE_SLACK: f64 = 2.0;

/// Whether this platform places windows in physical pixels. Windows does.
/// macOS and Linux place them in logical pixels (points), and tao multiplies
/// by the window's current scale factor to report physical ones, so a position
/// saved there only means something once divided by the scale it was taken at.
const POSITIONS_ARE_PHYSICAL: bool = cfg!(target_os = "windows");

#[derive(Clone, Copy, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
struct WindowGeometry {
    /// Outer top left corner and client area, in physical pixels: what
    /// `outer_position` and `inner_size` report.
    x: i32,
    y: i32,
    width: u32,
    height: u32,
    maximized: bool,
    /// The window's scale factor when those pixels were measured, 2 on a
    /// Retina screen. 0 in a file from a build that didn't record it.
    scale: f64,
}

/// A rectangle in the units windows are placed in on this platform (see
/// [`POSITIONS_ARE_PHYSICAL`]).
#[derive(Clone, Copy, Debug, PartialEq)]
struct Area {
    x: f64,
    y: f64,
    width: f64,
    height: f64,
}

impl Area {
    fn right(&self) -> f64 {
        self.x + self.width
    }

    fn bottom(&self) -> f64 {
        self.y + self.height
    }

    /// How much of this rectangle lies on `other`, as an area.
    fn overlap(&self, other: &Area) -> f64 {
        let width = self.right().min(other.right()) - self.x.max(other.x);
        let height = self.bottom().min(other.bottom()) - self.y.max(other.y);
        width.max(0.0) * height.max(0.0)
    }

    /// Whether a point lies on this rectangle. The right and bottom edges
    /// belong to the next display along, so a point on the line between two
    /// displays is on exactly one of them.
    fn contains(&self, x: f64, y: f64) -> bool {
        x >= self.x && x < self.right() && y >= self.y && y < self.bottom()
    }
}

/// One display, in placement units.
#[derive(Clone, Copy, Debug, PartialEq)]
struct Display {
    /// The whole screen.
    bounds: Area,
    /// What is left of it once the menu bar, Dock or taskbar is taken out.
    usable: Area,
    /// Placement units per logical pixel for a window on this display: the
    /// display's scale factor where positions are physical, otherwise 1.
    units_per_px: f64,
}

/// Where the main window opens: its outer top left corner in placement units,
/// and its client area in logical pixels, which is what `set_size` takes as a
/// `LogicalSize` on every platform.
#[derive(Clone, Copy, Debug, PartialEq)]
struct Placement {
    x: f64,
    y: f64,
    width: f64,
    height: f64,
}

/// What the restore knows about the window it restores into.
#[derive(Clone, Copy, Debug)]
struct Fit {
    /// The hidden window's scale factor now. It stands in for the one a file
    /// from an older build didn't record.
    scale_now: f64,
    /// The client area's minimum size from tauri.conf.json, logical pixels.
    min_width: f64,
    min_height: f64,
    /// Title bar and borders around the client area, logical pixels.
    frame_width: f64,
    frame_height: f64,
    /// [`POSITIONS_ARE_PHYSICAL`], passed in so the tests can cover both kinds.
    positions_physical: bool,
}

/// The last geometry seen, written out when the window closes.
///
/// Kept in memory rather than written per event because a drag across a desk
/// fires `Moved` per pixel, and a config file rewritten sixty times a second is
/// a config file that will eventually be truncated by a power cut.
#[derive(Default)]
struct WindowStateCache(Mutex<Option<WindowGeometry>>);

fn state_path<R: Runtime>(app: &AppHandle<R>) -> Option<PathBuf> {
    app.path().app_config_dir().ok().map(|dir| dir.join(STATE_FILE))
}

/// The saved geometry as written. Whether its rectangle is any use is
/// [`plan`]'s call, so a maximized flag over a damaged rectangle still counts.
fn load<R: Runtime>(app: &AppHandle<R>) -> Option<WindowGeometry> {
    let text = fs::read_to_string(state_path(app)?).ok()?;
    serde_json::from_str(&text).ok()
}

fn save<R: Runtime>(app: &AppHandle<R>, geometry: &WindowGeometry) {
    let Some(path) = state_path(app) else { return };
    if let Some(dir) = path.parent() {
        let _ = fs::create_dir_all(dir);
    }
    if let Ok(json) = serde_json::to_string_pretty(geometry) {
        let _ = fs::write(path, json);
    }
}

/// Size and place a saved window for the displays there are now, or `None` to
/// keep the centred default from tauri.conf.json.
fn plan(saved: &WindowGeometry, fit: &Fit, displays: &[Display]) -> Option<Placement> {
    // A rectangle this small is a damaged file, not a window anyone used.
    if saved.width < 200 || saved.height < 200 {
        return None;
    }
    let recorded = saved.scale.is_finite() && saved.scale > 0.0;
    let scale = if recorded { saved.scale } else { fit.scale_now };
    if !(scale.is_finite() && scale > 0.0) {
        return None;
    }
    let width = f64::from(saved.width) / scale;
    let height = f64::from(saved.height) / scale;
    // Nobody can drag the window smaller than its minimum, so a file from an
    // older build that reads as smaller than that at today's scale was written
    // at another one: the window was closed on a display of a different
    // density. There is no telling which, so the default beats a guess.
    if !recorded
        && (width + SIZE_SLACK < fit.min_width || height + SIZE_SLACK < fit.min_height)
    {
        return None;
    }
    // Never below the minimum, wherever the window ends up.
    let width = width.max(fit.min_width);
    let height = height.max(fit.min_height);
    let (x, y) = if fit.positions_physical {
        (f64::from(saved.x), f64::from(saved.y))
    } else {
        (f64::from(saved.x) / scale, f64::from(saved.y) / scale)
    };

    // No display list, so no grounds to move or reject the saved position.
    if displays.is_empty() {
        return Some(Placement { x, y, width, height });
    }

    // The whole window, frame included, in placement units. Where those are
    // pixels, it is measured at the scale it was saved at, which is the scale
    // of the display it was on.
    let unit = if fit.positions_physical { scale } else { 1.0 };
    let window = Area {
        x,
        y,
        width: (width + fit.frame_width) * unit,
        height: (height + fit.frame_height) * unit,
    };
    if !displays.iter().any(|display| title_bar_on(display, &window, unit)) {
        return None;
    }
    // All of it is on the displays there are, across two of them if that is
    // where it was left. It goes back exactly where it was.
    if wholly_on(&window, displays) {
        return Some(Placement { x, y, width, height });
    }

    // Part of it would be off every display, so it moves onto the display that
    // has most of it (the first one listed, on a tie). A window left mostly on
    // one screen must not jump to another because that one is listed first.
    let mut display = &displays[0];
    for other in &displays[1..] {
        if window.overlap(&other.bounds) > window.overlap(&display.bounds) {
            display = other;
        }
    }

    // No bigger than the room the display has for the client area once the
    // frame is drawn around it. A display smaller than the minimum gets the
    // minimum, which the window would insist on anyway.
    let unit = display.units_per_px;
    let area = display.usable;
    let width = width.min((area.width / unit - fit.frame_width).max(fit.min_width));
    let height = height.min((area.height / unit - fit.frame_height).max(fit.min_height));

    // Then keep the whole window in that display's usable area, moving it no
    // further than it has to go.
    let outer_width = (width + fit.frame_width) * unit;
    let outer_height = (height + fit.frame_height) * unit;
    let x = x.min(area.right() - outer_width).max(area.x);
    let y = y.min(area.bottom() - outer_height).max(area.y);
    Some(Placement { x, y, width, height })
}

/// Could a person still grab this window's title bar on this display?
/// `window` is the whole window, and `unit` its placement units per logical
/// pixel.
fn title_bar_on(display: &Display, window: &Area, unit: f64) -> bool {
    let area = &display.usable;
    let probe = window.y + TITLE_BAR_PROBE * unit;
    window.right() - GRAB_MARGIN * unit > area.x
        && window.x + GRAB_MARGIN * unit < area.right()
        // The title bar, not the whole window: a window hanging off the
        // bottom is still one you can drag back up.
        && probe >= area.y
        && probe < area.bottom()
}

/// Does every part of `window` lie on some display?
///
/// Cut along every display edge that crosses it, the window falls into pieces
/// that are each either all on one display or off all of them, so one point
/// per piece settles it. Displays that overlap, such as a mirrored pair that
/// lists the same rectangle twice, can't make a gap look covered.
fn wholly_on(window: &Area, displays: &[Display]) -> bool {
    let cuts = |start: f64, end: f64, edges: Vec<f64>| {
        let mut cuts: Vec<f64> =
            edges.into_iter().filter(|edge| *edge > start && *edge < end).collect();
        cuts.push(start);
        cuts.push(end);
        cuts.sort_by(f64::total_cmp);
        cuts.dedup();
        cuts
    };
    let columns = cuts(
        window.x,
        window.right(),
        displays.iter().flat_map(|display| [display.bounds.x, display.bounds.right()]).collect(),
    );
    let rows = cuts(
        window.y,
        window.bottom(),
        displays.iter().flat_map(|display| [display.bounds.y, display.bounds.bottom()]).collect(),
    );
    columns.windows(2).all(|column| {
        rows.windows(2).all(|row| {
            let x = (column[0] + column[1]) / 2.0;
            let y = (row[0] + row[1]) / 2.0;
            displays.iter().any(|display| display.bounds.contains(x, y))
        })
    })
}

/// The displays there are now, in placement units. Empty when the platform
/// gives no list.
fn displays<R: Runtime>(window: &tauri::WebviewWindow<R>) -> Vec<Display> {
    let Ok(monitors) = window.available_monitors() else { return Vec::new() };
    monitors
        .iter()
        .map(|monitor| {
            let scale = monitor.scale_factor();
            let scale = if scale.is_finite() && scale > 0.0 { scale } else { 1.0 };
            // A monitor's rectangles come in physical pixels at that monitor's
            // own scale. Where windows are placed in logical pixels, dividing
            // by it gives back the coordinates all the displays share.
            let (divide, units_per_px) = if POSITIONS_ARE_PHYSICAL { (1.0, scale) } else { (scale, 1.0) };
            let to_area = |position: PhysicalPosition<i32>, size: PhysicalSize<u32>| Area {
                x: f64::from(position.x) / divide,
                y: f64::from(position.y) / divide,
                width: f64::from(size.width) / divide,
                height: f64::from(size.height) / divide,
            };
            let usable = monitor.work_area();
            Display {
                bounds: to_area(*monitor.position(), *monitor.size()),
                usable: to_area(usable.position, usable.size),
                units_per_px,
            }
        })
        .collect()
}

/// Measure the window that is about to be restored into.
fn fit_for<R: Runtime>(app: &AppHandle<R>, window: &tauri::WebviewWindow<R>) -> Fit {
    let scale_now = window
        .scale_factor()
        .ok()
        .filter(|scale| scale.is_finite() && *scale > 0.0)
        .unwrap_or(1.0);
    let config = app.config().app.windows.iter().find(|window| window.label == MAIN_LABEL);
    // The hidden window already has its title bar and borders, so they are
    // measured rather than guessed per platform.
    let (frame_width, frame_height) = match (window.outer_size(), window.inner_size()) {
        (Ok(outer), Ok(inner)) => (
            f64::from(outer.width.saturating_sub(inner.width)) / scale_now,
            f64::from(outer.height.saturating_sub(inner.height)) / scale_now,
        ),
        _ => (0.0, 0.0),
    };
    Fit {
        scale_now,
        min_width: config.and_then(|window| window.min_width).unwrap_or(0.0),
        min_height: config.and_then(|window| window.min_height).unwrap_or(0.0),
        frame_width,
        frame_height,
        positions_physical: POSITIONS_ARE_PHYSICAL,
    }
}

/// Snapshot the main window, unless it is minimized or maximized.
///
/// A maximized window's rectangle is the display, not the size the user chose,
/// and restoring that as a plain size loses the size they would get back by
/// unmaximizing. The flag is kept instead.
///
/// `outer_position` with `inner_size`, deliberately. They are the pair the
/// setters take back: `set_position` places the window's top left corner, and
/// `set_size` sets the CLIENT area, title bar and border excluded. Saving
/// `outer_size` and restoring it through `set_size` is the creep bug where a
/// window grows by the height of its own title bar on every launch.
///
/// Both come in physical pixels at the window's scale factor, so the scale is
/// kept with them: it is what turns them back into the same size on a display
/// of another density.
fn capture<R: Runtime>(window: &tauri::WebviewWindow<R>) -> Option<WindowGeometry> {
    if window.is_minimized().unwrap_or(false) {
        return None;
    }
    let maximized = window.is_maximized().unwrap_or(false);
    let position = window.outer_position().ok()?;
    let size = window.inner_size().ok()?;
    let scale = window.scale_factor().ok()?;
    if position.x < MINIMIZED_SENTINEL || position.y < MINIMIZED_SENTINEL {
        return None;
    }
    if maximized {
        // Keep whatever restored geometry we already had and only note the flag.
        return Some(WindowGeometry { maximized: true, ..Default::default() });
    }
    Some(WindowGeometry {
        x: position.x,
        y: position.y,
        width: size.width,
        height: size.height,
        maximized: false,
        scale,
    })
}

/// Write the main window's last geometry to disk.
///
/// The window's own close event calls this. Quitting the app (Cmd+Q on macOS,
/// or Quit in the Dock) ends the run without closing the window first, so
/// lib.rs calls it on `RunEvent::Exit` too; without that, a size set before a
/// quit was never kept.
pub fn save_window_state<R: Runtime>(app: &AppHandle<R>) {
    let geometry = app
        .try_state::<WindowStateCache>()
        .and_then(|state| state.0.lock().ok().and_then(|slot| *slot));
    if let Some(geometry) = geometry {
        save(app, &geometry);
    }
}

/// Close every detached panel window. Called when the editor is going away.
pub fn close_panel_windows<R: Runtime>(app: &AppHandle<R>) {
    for (label, window) in app.webview_windows() {
        if label.starts_with(PANEL_PREFIX) {
            let _ = window.close();
        }
    }
}

/// One call `register` makes to put the saved window back.
#[derive(Clone, Copy, Debug, PartialEq)]
enum Step {
    Place(Placement),
    Maximize,
}

/// The calls that put a saved window back, in the order they are made.
fn restore_steps(saved: &WindowGeometry, fit: &Fit, displays: &[Display]) -> Vec<Step> {
    let mut steps = Vec::new();
    // The rectangle goes back first, maximized or not. A window is maximized
    // on the display it is on, and macOS and Windows keep the rectangle it had
    // as the size it goes back to when it is unmaximized.
    if let Some(place) = plan(saved, fit, displays) {
        steps.push(Step::Place(place));
    }
    if saved.maximized {
        steps.push(Step::Maximize);
    }
    steps
}

/// Restore the main window's place, and keep it from leaving orphans behind.
///
/// Call from `setup`, while `main` is still hidden behind the splash.
pub fn register<R: Runtime>(app: &AppHandle<R>) {
    app.manage(WindowStateCache::default());

    let Some(main) = app.get_webview_window(MAIN_LABEL) else { return };

    let restored = load(app);
    if let Some(geometry) = restored {
        // On macOS each of these calls is queued for the main thread and runs
        // after `setup` returns, in the order made, so the zoom that maximizes
        // the window starts from the rectangle put back before it.
        for step in restore_steps(&geometry, &fit_for(app, &main), &displays(&main)) {
            match step {
                Step::Place(place) => {
                    let position: Position = if POSITIONS_ARE_PHYSICAL {
                        PhysicalPosition::new(place.x.round() as i32, place.y.round() as i32).into()
                    } else {
                        LogicalPosition::new(place.x, place.y).into()
                    };
                    let _ = main.set_position(position);
                    let _ = main.set_size(LogicalSize::new(place.width, place.height));
                }
                Step::Maximize => {
                    let _ = main.maximize();
                }
            }
        }
        // A rectangle `plan` turns down is dropped on purpose: the window keeps
        // the centred default from tauri.conf.json, which is always on a
        // display that exists and at a size that suits the window. A maximized
        // one is then maximized there.
        if let Some(state) = app.try_state::<WindowStateCache>() {
            *state.0.lock().unwrap() = Some(geometry);
        }
    }

    let handle = app.clone();
    main.on_window_event(move |event| match event {
        // Moved and Resized are the cheap half: note it, write nothing.
        WindowEvent::Moved(_) | WindowEvent::Resized(_) => {
            let Some(window) = handle.get_webview_window(MAIN_LABEL) else { return };
            let Some(mut geometry) = capture(&window) else { return };
            if let Some(state) = handle.try_state::<WindowStateCache>() {
                let mut slot = state.0.lock().unwrap();
                if geometry.maximized {
                    // Keep the restored rectangle underneath the flag, so
                    // unmaximizing after a restart lands where it used to.
                    if let Some(previous) = *slot {
                        geometry.x = previous.x;
                        geometry.y = previous.y;
                        geometry.width = previous.width;
                        geometry.height = previous.height;
                        // The scale those pixels were measured at goes with them.
                        geometry.scale = previous.scale;
                    }
                }
                *slot = Some(geometry);
            }
        }
        // The editor is going. Write the position out and take its panels with
        // it, before the runtime decides whether the app should exit.
        WindowEvent::CloseRequested { .. } | WindowEvent::Destroyed => {
            close_panel_windows(&handle);
            save_window_state(&handle);
        }
        _ => {}
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    const fn area(x: f64, y: f64, width: f64, height: f64) -> Area {
        Area { x, y, width, height }
    }

    /// A 14 inch MacBook Pro screen in points: the whole screen, and what is
    /// left once the menu bar and Dock are taken out.
    const LAPTOP: Display = Display {
        bounds: area(0.0, 0.0, 1512.0, 982.0),
        usable: area(0.0, 38.0, 1512.0, 853.0),
        units_per_px: 1.0,
    };

    /// A 1440p monitor to the right of the laptop, with its own menu bar.
    const EXTERNAL: Display = Display {
        bounds: area(1512.0, 0.0, 2560.0, 1440.0),
        usable: area(1512.0, 25.0, 2560.0, 1415.0),
        units_per_px: 1.0,
    };

    /// The Mac editor on that 2x screen: the minimum from tauri.conf.json and
    /// a 28 point title bar.
    const MAC: Fit = Fit {
        scale_now: 2.0,
        min_width: 1024.0,
        min_height: 680.0,
        frame_width: 0.0,
        frame_height: 28.0,
        positions_physical: false,
    };

    fn saved(x: i32, y: i32, width: u32, height: u32, scale: f64) -> WindowGeometry {
        WindowGeometry { x, y, width, height, maximized: false, scale }
    }

    fn place(x: f64, y: f64, width: f64, height: f64) -> Placement {
        Placement { x, y, width, height }
    }

    #[test]
    fn an_old_file_from_a_standard_monitor_does_not_open_at_half_size() {
        // The file that opened the editor at 720 x 450 points: written on a 1x
        // monitor by a build that kept no scale, then read on the 2x screen.
        assert_eq!(plan(&saved(430, 277, 1440, 900, 0.0), &MAC, &[LAPTOP]), None);
    }

    #[test]
    fn an_old_file_that_fits_today_is_still_restored() {
        let placed = plan(&saved(144, 160, 2400, 1500, 0.0), &MAC, &[LAPTOP]);
        assert_eq!(placed, Some(place(72.0, 80.0, 1200.0, 750.0)));
    }

    #[test]
    fn the_same_display_gives_back_what_was_saved() {
        let placed = plan(&saved(200, 120, 2400, 1400, 2.0), &MAC, &[LAPTOP]);
        assert_eq!(placed, Some(place(100.0, 60.0, 1200.0, 700.0)));
    }

    #[test]
    fn a_recorded_scale_keeps_the_size_in_points_on_another_display() {
        // 1440 x 760 pixels on a 1x monitor are 1440 x 760 points on a 2x one.
        let placed = plan(&saved(30, 50, 1440, 760, 1.0), &MAC, &[LAPTOP]);
        assert_eq!(placed, Some(place(30.0, 50.0, 1440.0, 760.0)));
    }

    #[test]
    fn never_smaller_than_the_minimum() {
        let placed = plan(&saved(200, 120, 1800, 1000, 2.0), &MAC, &[LAPTOP]).unwrap();
        assert_eq!((placed.width, placed.height), (1024.0, 680.0));
    }

    #[test]
    fn never_bigger_than_the_display_and_kept_on_it() {
        // Nearly the whole of a 2560 x 1440 monitor, opened on the laptop alone.
        let placed = plan(&saved(11, 30, 2560, 1316, 1.0), &MAC, &[LAPTOP]);
        assert_eq!(placed, Some(place(0.0, 38.0, 1512.0, 825.0)));
    }

    #[test]
    fn a_window_hanging_off_the_edge_is_moved_back_on() {
        let placed = plan(&saved(430, 277, 1440, 760, 1.0), &MAC, &[LAPTOP]).unwrap();
        assert_eq!((placed.x, placed.y), (72.0, 103.0));
        // The same with the screen listed twice, as a mirrored pair can be:
        // two copies of one screen don't cover the part that is off it.
        let mirrored = plan(&saved(430, 277, 1440, 760, 1.0), &MAC, &[LAPTOP, LAPTOP]).unwrap();
        assert_eq!((mirrored.x, mirrored.y), (72.0, 103.0));
    }

    #[test]
    fn a_window_across_two_displays_reopens_where_it_was() {
        // The review's case: 112 points of a 1200 point window on the laptop
        // and 1088 on the monitor, with the laptop listed first.
        let placed = plan(&saved(2800, 200, 2400, 1600, 2.0), &MAC, &[LAPTOP, EXTERNAL]);
        assert_eq!(placed, Some(place(1400.0, 100.0, 1200.0, 800.0)));
    }

    #[test]
    fn a_window_partly_off_screen_moves_onto_the_display_with_most_of_it() {
        // Mostly on the monitor and hanging off its bottom edge: it moves up on
        // the monitor instead of over to the laptop, which is listed first.
        let placed = plan(&saved(2600, 1200, 2400, 1800, 2.0), &MAC, &[LAPTOP, EXTERNAL]);
        assert_eq!(placed, Some(place(1512.0, 512.0, 1200.0, 900.0)));
    }

    #[test]
    fn a_maximized_window_goes_back_to_its_display_before_it_is_maximized() {
        // Maximized on the monitor, with the rectangle it had before kept
        // underneath the flag.
        let geometry = WindowGeometry { maximized: true, ..saved(4000, 300, 2400, 1600, 2.0) };
        assert_eq!(
            restore_steps(&geometry, &MAC, &[LAPTOP, EXTERNAL]),
            vec![Step::Place(place(2000.0, 150.0, 1200.0, 800.0)), Step::Maximize],
        );
        // With no rectangle to go back to, the default is maximized where it is.
        let flag_only = WindowGeometry { maximized: true, ..Default::default() };
        assert_eq!(restore_steps(&flag_only, &MAC, &[LAPTOP, EXTERNAL]), vec![Step::Maximize]);
    }

    #[test]
    fn a_display_that_is_gone_keeps_the_default() {
        assert_eq!(plan(&saved(4000, 100, 2400, 1400, 2.0), &MAC, &[LAPTOP]), None);
    }

    #[test]
    fn a_title_bar_under_the_menu_bar_keeps_the_default() {
        // On the screen, but with its title bar where no mouse can grab it.
        assert_eq!(plan(&saved(200, 10, 2400, 1400, 2.0), &MAC, &[LAPTOP]), None);
    }

    #[test]
    fn a_damaged_rectangle_keeps_the_default() {
        assert_eq!(plan(&saved(0, 0, 0, 0, 2.0), &MAC, &[LAPTOP]), None);
    }

    #[test]
    fn no_display_list_keeps_the_saved_place() {
        let placed = plan(&saved(200, 120, 2400, 1400, 2.0), &MAC, &[]);
        assert_eq!(placed, Some(place(100.0, 60.0, 1200.0, 700.0)));
    }

    #[test]
    fn windows_places_in_pixels_on_each_monitor() {
        // A 150% monitor to the right of a 100% one, as Windows lays them out,
        // each with a taskbar along its bottom edge.
        let left = Display {
            bounds: area(0.0, 0.0, 1920.0, 1080.0),
            usable: area(0.0, 0.0, 1920.0, 1032.0),
            units_per_px: 1.0,
        };
        let right = Display {
            bounds: area(1920.0, 0.0, 3840.0, 2160.0),
            usable: area(1920.0, 0.0, 3840.0, 2088.0),
            units_per_px: 1.5,
        };
        let windows = Fit {
            scale_now: 1.0,
            frame_width: 16.0,
            frame_height: 39.0,
            positions_physical: true,
            ..MAC
        };
        // 1440 x 900 logical pixels are 2160 x 1350 pixels on the 150% monitor.
        let placed = plan(&saved(2200, 100, 2160, 1350, 1.5), &windows, &[left, right]);
        assert_eq!(placed, Some(place(2200.0, 100.0, 1440.0, 900.0)));
        // Hanging off that monitor's right edge, it moves back by the monitor's
        // own pixels: the window is (1440 + 16) x 1.5 = 2184 pixels wide.
        let placed = plan(&saved(5000, 100, 2160, 1350, 1.5), &windows, &[left, right]);
        assert_eq!(placed, Some(place(3576.0, 100.0, 1440.0, 900.0)));
    }

    #[test]
    fn files_from_older_builds_read_as_unrecorded() {
        let old: WindowGeometry =
            serde_json::from_str(r#"{"x":430,"y":277,"width":1440,"height":900,"maximized":false}"#)
                .unwrap();
        assert_eq!(old, saved(430, 277, 1440, 900, 0.0));
        let new = saved(144, 160, 2400, 1500, 2.0);
        let text = serde_json::to_string(&new).unwrap();
        assert_eq!(serde_json::from_str::<WindowGeometry>(&text).unwrap(), new);
    }
}
