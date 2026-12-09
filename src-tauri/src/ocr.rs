//! The text in a picture, for the caption words on store screenshots
//! (Growth's Competitors, src/lib/growth/captions.ts): Vision's
//! `VNRecognizeTextRequest` at its accurate level, on macOS 10.15 and later.
//! The page decides which lines are a caption; this only reads.
//!
//! The page sends raw RGBA (one picture, at most `MAX_SIDE` on its long side)
//! as the request body, with its size in two headers and the languages to read
//! in a third (`en-US,ja-JP`, the first preferred). It gets back one entry per
//! line Vision found: the text, its box from 0 to 1 measured from the
//! picture's top left corner, and Vision's confidence. Editor windows only, as
//! for the background remover. Other systems answer that they cannot read text.

use serde::Serialize;
use tauri::ipc::{InvokeBody, Request};
use tauri::Runtime;

/// Longest side the page sends. Captions are large, and the page sends 1600.
const MAX_SIDE: usize = 4096;
/// Languages the page may ask for in one request.
const MAX_LANGUAGES: usize = 4;

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct TextLine {
    pub text: String,
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
    pub confidence: f32,
}

fn header<'a>(request: &'a Request<'_>, name: &str) -> Option<&'a str> {
    request
        .headers()
        .get(name)
        .and_then(|value| value.to_str().ok())
}

fn size(request: &Request<'_>, name: &str) -> Result<usize, String> {
    header(request, name)
        .and_then(|value| value.parse::<usize>().ok())
        .ok_or_else(|| format!("The text request is missing {name}"))
}

/// The languages a request names: tags of letters, digits and hyphens only, a
/// few at most. Anything else is dropped rather than handed to Vision.
fn languages(value: Option<&str>) -> Vec<String> {
    value
        .unwrap_or_default()
        .split(',')
        .map(str::trim)
        .filter(|tag| {
            !tag.is_empty()
                && tag.len() <= 16
                && tag.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
        })
        .take(MAX_LANGUAGES)
        .map(str::to_owned)
        .collect()
}

/// Whether this computer can read text in a picture: a Mac, in an editor window.
#[tauri::command]
pub fn abs_ocr_available<R: Runtime>(window: tauri::Window<R>) -> bool {
    crate::settings::is_editor_window(window.label()) && imp::available()
}

#[tauri::command]
pub async fn abs_ocr_text<R: Runtime>(
    window: tauri::Window<R>,
    request: Request<'_>,
) -> Result<Vec<TextLine>, String> {
    if !crate::settings::is_editor_window(window.label()) {
        return Err("Only an editor window can read the text in a picture".into());
    }
    let width = size(&request, "x-osg-width")?;
    let height = size(&request, "x-osg-height")?;
    if width == 0 || height == 0 || width > MAX_SIDE || height > MAX_SIDE {
        return Err(format!(
            "A picture of {width} by {height} pixels cannot be read here"
        ));
    }
    let wanted = languages(header(&request, "x-osg-languages"));
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err("The text request carried no picture".into());
    };
    if bytes.len() != width * height * 4 {
        return Err("The picture's size does not match its pixels".into());
    }
    let rgba = bytes.clone();
    tauri::async_runtime::spawn_blocking(move || imp::read_text(&rgba, width, height, &wanted))
        .await
        .map_err(|error| error.to_string())?
}

/// The languages to set on the request: each wanted one Vision can read, by the
/// exact tag or else by its language part ("pt" finds "pt-BR"), in the order
/// asked, each once.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
fn pick_languages(wanted: &[String], supported: &[String]) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for tag in wanted {
        let exact = supported.iter().find(|one| one.eq_ignore_ascii_case(tag));
        let language = tag.split('-').next().unwrap_or_default();
        let by_language = || {
            supported.iter().find(|one| {
                one.split('-')
                    .next()
                    .is_some_and(|part| part.eq_ignore_ascii_case(language))
            })
        };
        if let Some(found) = exact.or_else(by_language) {
            if !out.contains(found) {
                out.push(found.clone());
            }
        }
    }
    out
}

#[cfg(target_os = "macos")]
mod imp {
    use super::{pick_languages, TextLine};
    use objc2::rc::Retained;
    use objc2::runtime::{AnyClass, NSObjectProtocol};
    use objc2::{sel, AnyThread};
    use objc2_core_foundation::CFData;
    use objc2_core_graphics::{
        CGBitmapInfo, CGColorRenderingIntent, CGColorSpace, CGDataProvider, CGImage,
        CGImageAlphaInfo,
    };
    use objc2_foundation::{NSArray, NSDictionary, NSString};
    use objc2_vision::{
        VNImageRequestHandler, VNRecognizeTextRequest, VNRequest, VNRequestTextRecognitionLevel,
    };

    pub fn available() -> bool {
        AnyClass::get(c"VNRecognizeTextRequest").is_some()
    }

    pub fn read_text(
        rgba: &[u8],
        width: usize,
        height: usize,
        wanted: &[String],
    ) -> Result<Vec<TextLine>, String> {
        if !available() {
            return Err("Reading the text in a picture needs macOS 10.15 or later".into());
        }
        let data = CFData::from_bytes(rgba);
        let provider = CGDataProvider::with_cf_data(Some(&data))
            .ok_or("The picture could not be handed to Vision")?;
        let space = CGColorSpace::new_device_rgb().ok_or("No colour space for the picture")?;
        // SAFETY: the provider holds width * height * 4 bytes, which is what
        // 8 bits a channel, 32 a pixel and width * 4 a row describe; decode is null.
        let image = unsafe {
            CGImage::new(
                width,
                height,
                8,
                32,
                width * 4,
                Some(&space),
                CGBitmapInfo(CGImageAlphaInfo::NoneSkipLast.0),
                Some(&provider),
                std::ptr::null(),
                false,
                CGColorRenderingIntent::RenderingIntentDefault,
            )
        }
        .ok_or("The picture could not be read")?;

        let options = NSDictionary::new();
        // SAFETY: an empty options dictionary is valid for any image.
        let handler = unsafe {
            VNImageRequestHandler::initWithCGImage_options(
                VNImageRequestHandler::alloc(),
                &image,
                &options,
            )
        };
        let request = VNRecognizeTextRequest::new();
        request.setRecognitionLevel(VNRequestTextRecognitionLevel::Accurate);
        request.setUsesLanguageCorrection(true);
        // The list of languages Vision reads came in macOS 12; before that the
        // accurate level reads English, its default.
        if request.respondsToSelector(sel!(supportedRecognitionLanguagesAndReturnError:)) {
            // SAFETY: the selector exists on this system, checked just above.
            let supported: Vec<String> =
                unsafe { request.supportedRecognitionLanguagesAndReturnError() }
                    .map(|list| list.iter().map(|tag| tag.to_string()).collect())
                    .unwrap_or_default();
            let picked = pick_languages(wanted, &supported);
            if !picked.is_empty() {
                let tags: Vec<Retained<NSString>> =
                    picked.iter().map(|tag| NSString::from_str(tag)).collect();
                request.setRecognitionLanguages(&NSArray::from_retained_slice(&tags));
            }
        }
        let as_request: Retained<VNRequest> =
            Retained::into_super(Retained::into_super(request.clone()));
        handler
            .performRequests_error(&NSArray::from_retained_slice(&[as_request]))
            .map_err(|error| {
                format!(
                    "Vision could not read the picture: {}",
                    error.localizedDescription()
                )
            })?;

        let mut lines = Vec::new();
        for observation in request.results().map(|list| list.to_vec()).unwrap_or_default() {
            let Some(best) = observation.topCandidates(1).firstObject() else {
                continue;
            };
            // SAFETY: the observation came from this handler's request.
            let bounds = unsafe { observation.boundingBox() };
            // Vision measures from the bottom left; the page from the top left.
            lines.push(TextLine {
                text: best.string().to_string(),
                x: bounds.origin.x,
                y: 1.0 - bounds.origin.y - bounds.size.height,
                width: bounds.size.width,
                height: bounds.size.height,
                confidence: best.confidence(),
            });
        }
        Ok(lines)
    }
}

#[cfg(not(target_os = "macos"))]
mod imp {
    use super::TextLine;

    pub fn available() -> bool {
        false
    }

    pub fn read_text(
        _rgba: &[u8],
        _width: usize,
        _height: usize,
        _wanted: &[String],
    ) -> Result<Vec<TextLine>, String> {
        Err("Reading the text in a picture needs the desktop app on a Mac".into())
    }
}

#[cfg(test)]
mod tests {
    use super::{languages, pick_languages};

    #[test]
    fn a_request_names_a_few_plain_language_tags() {
        assert_eq!(languages(Some("ja-JP, en-US")), vec!["ja-JP", "en-US"]);
        assert_eq!(languages(Some("en-US,<x>,zh-Hans")), vec!["en-US", "zh-Hans"]);
        assert_eq!(languages(None), Vec::<String>::new());
        assert_eq!(languages(Some("a,b,c,d,e,f")).len(), 4);
    }

    #[test]
    fn languages_are_matched_to_the_ones_vision_reads() {
        let supported: Vec<String> = ["en-US", "fr-FR", "pt-BR", "zh-Hans", "zh-Hant", "ja-JP"]
            .iter()
            .map(|tag| tag.to_string())
            .collect();
        let wanted = |tags: &[&str]| tags.iter().map(|tag| tag.to_string()).collect::<Vec<_>>();
        assert_eq!(pick_languages(&wanted(&["ja-JP", "en-US"]), &supported), vec!["ja-JP", "en-US"]);
        // A language part finds the tag Vision has for it.
        assert_eq!(pick_languages(&wanted(&["pt-PT", "en-GB"]), &supported), vec!["pt-BR", "en-US"]);
        // The exact tag wins over another script of the same language.
        assert_eq!(pick_languages(&wanted(&["zh-Hant"]), &supported), vec!["zh-Hant"]);
        // A language Vision cannot read is left out, and nothing is set twice.
        assert_eq!(pick_languages(&wanted(&["hi-IN", "en-US", "en-GB"]), &supported), vec!["en-US"]);
    }

    /// Vision on a real store screenshot. Needs the picture as raw RGBA named
    /// `<anything>_<width>x<height>.rgba` in OSG_OCR_FIXTURE, with a `.txt`
    /// beside it holding a word of its caption, so it runs on a Mac where
    /// someone gave it one and is skipped everywhere else.
    #[cfg(target_os = "macos")]
    #[test]
    fn vision_reads_a_screenshot_caption() {
        let Ok(path) = std::env::var("OSG_OCR_FIXTURE") else {
            return;
        };
        let size = path.rsplit('_').next().unwrap().trim_end_matches(".rgba").to_string();
        let (w, h) = size.split_once('x').unwrap();
        let (width, height): (usize, usize) = (w.parse().unwrap(), h.parse().unwrap());
        let rgba = std::fs::read(&path).unwrap();
        let word = std::fs::read_to_string(path.replace(".rgba", ".txt")).unwrap();
        let started = std::time::Instant::now();
        let lines = super::imp::read_text(&rgba, width, height, &["en-US".to_string()]).unwrap();
        println!("vision: {} lines in {:?}", lines.len(), started.elapsed());
        for line in &lines {
            println!("  {:.3} {:.4} {:.2} {}", line.y, line.height, line.confidence, line.text);
        }
        let wanted = word.trim().to_lowercase();
        assert!(
            lines.iter().any(|line| line.text.to_lowercase().contains(&wanted)),
            "Vision did not read {wanted:?}"
        );
        // Boxes are measured from the top left, inside the picture.
        assert!(lines.iter().all(|line| (0.0..=1.0).contains(&line.y) && line.height > 0.0));
    }

    /// Vision answers for a picture drawn here: needs a Mac.
    #[cfg(target_os = "macos")]
    #[test]
    fn vision_reads_a_line_of_text() {
        // A 400 x 120 white picture with a black bar is enough to prove the
        // call works end to end: Vision answers without an error, whatever it
        // finds in a bar.
        let (width, height) = (400usize, 120usize);
        let mut rgba = vec![255u8; width * height * 4];
        for y in 50..70 {
            for x in 40..360 {
                let at = (y * width + x) * 4;
                rgba[at..at + 3].copy_from_slice(&[0, 0, 0]);
            }
        }
        let lines = super::imp::read_text(&rgba, width, height, &["en-US".to_string()]);
        assert!(lines.is_ok(), "Vision failed: {:?}", lines.err());
    }
}
