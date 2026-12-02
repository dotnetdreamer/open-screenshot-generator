//! Covers painted into a picture of a page, for Ask AI's "Screenshot the
//! browser" (growth_browser.rs). The page's driver says where its keys,
//! tokens and private boxes are, and which parts it can't read
//! (src/lib/growth/setup/driver.ts, `cover`); closed shadow roots, which no
//! script in the page can look into, are found here from the DevTools
//! protocol's view of the page. Every one of them is painted over in the
//! picture itself, so nothing the page draws (a dialog in the top layer, say)
//! can sit over a cover, and the page is never changed.

use serde::{Deserialize, Serialize};
use serde_json::Value;

/// A place to cover, in CSS pixels from the top left of the page's view
/// (protocol.ts CoverBox).
#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq)]
pub struct CoverBox {
    pub left: f64,
    pub top: f64,
    pub width: f64,
    pub height: f64,
}

/// The covers' colour: the app's own dark grey, as the old on-page covers were.
const COVER: [u8; 4] = [0x18, 0x18, 0x1b, 0xff];

/// How far a cover reaches past what it covers, in CSS pixels: a glyph's
/// edges and a box's border go under it too.
const MARGIN_X: f64 = 3.0;
const MARGIN_Y: f64 = 2.0;

/// The nodes whose box must be covered whole because no script can see into
/// them, from DOM.getDocument with `pierce` (every shadow root and every
/// same-process frame's document): each host of a closed shadow root in the
/// page itself, and for one inside a frame, the frame's element in the page,
/// so the box is in the page's own coordinates. By backendNodeId, each once.
pub fn closed_root_hosts(document: &Value) -> Vec<i64> {
    fn walk(node: &Value, frame: Option<i64>, out: &mut Vec<i64>) {
        let id = node.get("backendNodeId").and_then(Value::as_i64);
        if let Some(roots) = node.get("shadowRoots").and_then(Value::as_array) {
            if roots.iter().any(|root| root.get("shadowRootType").and_then(Value::as_str) == Some("closed")) {
                if let Some(host) = frame.or(id) {
                    if !out.contains(&host) {
                        out.push(host);
                    }
                }
            }
            for root in roots {
                walk(root, frame, out);
            }
        }
        if let Some(children) = node.get("children").and_then(Value::as_array) {
            for child in children {
                walk(child, frame, out);
            }
        }
        if let Some(inner) = node.get("contentDocument") {
            walk(inner, frame.or(id), out);
        }
    }
    let mut out = Vec::new();
    if let Some(root) = document.get("root") {
        walk(root, None, &mut out);
    }
    out
}

/// The box a DOM.getBoxModel quad (eight numbers, its four corners) covers.
pub fn box_of_quad(quad: &Value) -> Option<CoverBox> {
    let numbers: Vec<f64> = quad.as_array()?.iter().filter_map(Value::as_f64).collect();
    if numbers.len() != 8 {
        return None;
    }
    let xs = [numbers[0], numbers[2], numbers[4], numbers[6]];
    let ys = [numbers[1], numbers[3], numbers[5], numbers[7]];
    let left = xs.iter().cloned().fold(f64::INFINITY, f64::min);
    let right = xs.iter().cloned().fold(f64::NEG_INFINITY, f64::max);
    let top = ys.iter().cloned().fold(f64::INFINITY, f64::min);
    let bottom = ys.iter().cloned().fold(f64::NEG_INFINITY, f64::max);
    (right > left && bottom > top).then_some(CoverBox { left, top, width: right - left, height: bottom - top })
}

/// Whether two lists of covers are the same places, to within a pixel.
pub fn same_covers(a: &[CoverBox], b: &[CoverBox]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    let key = |boxes: &[CoverBox]| {
        let mut out: Vec<[i64; 4]> = boxes
            .iter()
            .map(|cover| [cover.left.round() as i64, cover.top.round() as i64, cover.width.round() as i64, cover.height.round() as i64])
            .collect();
        out.sort();
        out
    };
    key(a).iter().zip(key(b).iter()).all(|(x, y)| x.iter().zip(y.iter()).all(|(p, q)| (p - q).abs() <= 1))
}

/// Paints `covers` over a PNG of a page whose view is `css_width` CSS pixels
/// wide, and gives the PNG back. The picture's own width says how many of its
/// pixels make a CSS pixel, whatever the screen's scale or the page's zoom.
pub fn paint(png_bytes: &[u8], covers: &[CoverBox], css_width: f64) -> Result<Vec<u8>, String> {
    let mut decoder = png::Decoder::new(std::io::Cursor::new(png_bytes));
    decoder.set_transformations(png::Transformations::normalize_to_color8());
    let mut reader = decoder.read_info().map_err(|e| format!("The picture could not be read: {e}"))?;
    let size = reader.output_buffer_size().ok_or("The picture is too large")?;
    let mut buffer = vec![0u8; size];
    let info = reader.next_frame(&mut buffer).map_err(|e| format!("The picture could not be read: {e}"))?;
    let (width, height) = (info.width as usize, info.height as usize);
    let samples = &buffer[..info.buffer_size()];
    let per_pixel = match info.color_type {
        png::ColorType::Grayscale => 1,
        png::ColorType::GrayscaleAlpha => 2,
        png::ColorType::Rgb => 3,
        png::ColorType::Rgba => 4,
        png::ColorType::Indexed => return Err("The picture has a palette the covers can't be painted into".into()),
    };
    let line = info.line_size;
    let mut rgba = vec![0u8; width * height * 4];
    for y in 0..height {
        for x in 0..width {
            let from = y * line + x * per_pixel;
            let to = (y * width + x) * 4;
            let pixel = &samples[from..from + per_pixel];
            rgba[to..to + 4].copy_from_slice(&match per_pixel {
                1 => [pixel[0], pixel[0], pixel[0], 0xff],
                2 => [pixel[0], pixel[0], pixel[0], pixel[1]],
                3 => [pixel[0], pixel[1], pixel[2], 0xff],
                _ => [pixel[0], pixel[1], pixel[2], pixel[3]],
            });
        }
    }
    if css_width > 0.0 {
        let scale = width as f64 / css_width;
        for cover in covers {
            let clamp = |value: f64, limit: usize| (value.max(0.0) as usize).min(limit);
            let x0 = clamp(((cover.left - MARGIN_X) * scale).floor(), width);
            let y0 = clamp(((cover.top - MARGIN_Y) * scale).floor(), height);
            let x1 = clamp(((cover.left + cover.width + MARGIN_X) * scale).ceil(), width);
            let y1 = clamp(((cover.top + cover.height + MARGIN_Y) * scale).ceil(), height);
            for y in y0..y1 {
                for x in x0..x1 {
                    let at = (y * width + x) * 4;
                    rgba[at..at + 4].copy_from_slice(&COVER);
                }
            }
        }
    }
    let mut out = Vec::new();
    {
        let mut encoder = png::Encoder::new(&mut out, width as u32, height as u32);
        encoder.set_color(png::ColorType::Rgba);
        encoder.set_depth(png::BitDepth::Eight);
        let mut writer = encoder.write_header().map_err(|e| e.to_string())?;
        writer.write_image_data(&rgba).map_err(|e| e.to_string())?;
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn picture(width: u32, height: u32, rgba: [u8; 4]) -> Vec<u8> {
        let mut out = Vec::new();
        {
            let mut encoder = png::Encoder::new(&mut out, width, height);
            encoder.set_color(png::ColorType::Rgba);
            encoder.set_depth(png::BitDepth::Eight);
            let mut writer = encoder.write_header().unwrap();
            writer.write_image_data(&rgba.repeat((width * height) as usize)).unwrap();
        }
        out
    }

    fn pixels(png_bytes: &[u8]) -> (usize, Vec<u8>) {
        let decoder = png::Decoder::new(std::io::Cursor::new(png_bytes));
        let mut reader = decoder.read_info().unwrap();
        let mut buffer = vec![0u8; reader.output_buffer_size().unwrap()];
        let info = reader.next_frame(&mut buffer).unwrap();
        (info.width as usize, buffer[..info.buffer_size()].to_vec())
    }

    #[test]
    fn covers_are_painted_where_the_page_said_at_the_pictures_scale() {
        // A page 100 CSS pixels wide in a picture 200 pixels wide: a screen at 200%.
        let white = picture(200, 100, [255, 255, 255, 255]);
        let painted = paint(&white, &[CoverBox { left: 20.0, top: 10.0, width: 10.0, height: 5.0 }], 100.0).unwrap();
        let (width, rgba) = pixels(&painted);
        let at = |x: usize, y: usize| rgba[(y * width + x) * 4..(y * width + x) * 4 + 4].to_vec();
        // Inside the cover, and its margin (3 and 2 CSS pixels): dark.
        assert_eq!(at(50, 25), COVER.to_vec());
        assert_eq!(at(35, 17), COVER.to_vec());
        assert_eq!(at(65, 33), COVER.to_vec());
        // Past the margin: as it was.
        assert_eq!(at(33, 25), vec![255, 255, 255, 255]);
        assert_eq!(at(50, 40), vec![255, 255, 255, 255]);
    }

    #[test]
    fn a_cover_past_the_edge_stops_at_it() {
        let white = picture(50, 50, [255, 255, 255, 255]);
        let painted = paint(&white, &[CoverBox { left: -20.0, top: 40.0, width: 200.0, height: 30.0 }], 50.0).unwrap();
        let (width, rgba) = pixels(&painted);
        assert_eq!(width, 50);
        assert_eq!(rgba.len(), 50 * 50 * 4);
        assert_eq!(&rgba[(49 * 50 + 49) * 4..(49 * 50 + 49) * 4 + 4], &COVER);
        assert_eq!(&rgba[0..4], &[255, 255, 255, 255]);
    }

    #[test]
    fn closed_shadow_roots_are_found_and_one_in_a_frame_covers_its_frame() {
        let document = json!({ "root": { "backendNodeId": 1, "children": [
            { "backendNodeId": 2, "shadowRoots": [{ "backendNodeId": 3, "shadowRootType": "open", "children": [
                { "backendNodeId": 4, "shadowRoots": [{ "backendNodeId": 5, "shadowRootType": "closed" }] }
            ] }] },
            // A text box's own shadow root is the browser's, not a closed one of the page's.
            { "backendNodeId": 6, "shadowRoots": [{ "backendNodeId": 7, "shadowRootType": "user-agent" }] },
            { "backendNodeId": 8, "contentDocument": { "backendNodeId": 9, "children": [
                { "backendNodeId": 10, "shadowRoots": [{ "backendNodeId": 11, "shadowRootType": "closed" }] },
                { "backendNodeId": 12, "shadowRoots": [{ "backendNodeId": 13, "shadowRootType": "closed" }] }
            ] } }
        ] } });
        assert_eq!(closed_root_hosts(&document), vec![4, 8]);
    }

    #[test]
    fn a_quad_gives_the_box_around_it_and_lists_of_covers_compare_by_place() {
        let quad = json!([10.0, 20.0, 110.0, 20.0, 110.0, 70.0, 10.0, 70.0]);
        assert_eq!(box_of_quad(&quad), Some(CoverBox { left: 10.0, top: 20.0, width: 100.0, height: 50.0 }));
        assert_eq!(box_of_quad(&json!([1.0, 2.0])), None);
        let a = [CoverBox { left: 1.0, top: 2.0, width: 3.0, height: 4.0 }, CoverBox { left: 9.0, top: 9.0, width: 9.0, height: 9.0 }];
        let b = [CoverBox { left: 9.4, top: 9.0, width: 9.0, height: 9.0 }, CoverBox { left: 1.0, top: 2.0, width: 3.0, height: 4.0 }];
        assert!(same_covers(&a, &b));
        assert!(!same_covers(&a, &b[..1]));
        assert!(!same_covers(&a, &[a[0], CoverBox { left: 30.0, top: 9.0, width: 9.0, height: 9.0 }]));
    }
}
