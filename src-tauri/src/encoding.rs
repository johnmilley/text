//! Text encodings and line endings: what a file on disk uses, and how to write
//! it back the same way.
//!
//! The editor only ever sees UTF-8 text with `\n` line breaks. A file's actual
//! format is worked out on read and remembered per path, so saving an old
//! Windows-1252 or UTF-16 document, or anything with CRLF endings, changes the
//! words that were edited and nothing else.

use encoding_rs::{Encoding, UTF_16BE, UTF_16LE, UTF_8, WINDOWS_1252};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{LazyLock, Mutex};

#[derive(Clone, Copy, PartialEq, Debug)]
pub enum Eol {
    Lf,
    CrLf,
    Cr,
}

impl Eol {
    pub fn label(self) -> &'static str {
        match self {
            Eol::Lf => "LF",
            Eol::CrLf => "CRLF",
            Eol::Cr => "CR",
        }
    }

    pub fn from_label(label: &str) -> Option<Self> {
        [Eol::Lf, Eol::CrLf, Eol::Cr].into_iter().find(|e| e.label() == label)
    }

    /// The ending most of the file uses (mixed files settle on the majority).
    fn of(text: &str) -> Self {
        let crlf = text.matches("\r\n").count();
        let lf = text.matches('\n').count() - crlf;
        let cr = text.matches('\r').count() - crlf;
        if crlf > lf && crlf >= cr {
            Eol::CrLf
        } else if cr > lf {
            Eol::Cr
        } else {
            Eol::Lf
        }
    }
}

#[derive(Clone, Copy, PartialEq, Debug)]
pub struct Format {
    pub encoding: &'static Encoding,
    pub bom: bool,
    pub eol: Eol,
}

impl Default for Format {
    fn default() -> Self {
        Format { encoding: UTF_8, bom: false, eol: Eol::Lf }
    }
}

impl Format {
    /// "UTF-8", "UTF-8 BOM", "UTF-16LE", "windows-1252", …
    pub fn label(&self) -> String {
        // a BOM is the norm for UTF-16; only UTF-8 makes a point of it
        if self.bom && self.encoding == UTF_8 {
            "UTF-8 BOM".into()
        } else {
            self.encoding.name().into()
        }
    }

    /// Switch to the encoding named by `label` (as produced by `label()`, or
    /// any WHATWG encoding name).
    pub fn with_label(mut self, label: &str) -> Result<Self, String> {
        let name = label.strip_suffix(" BOM").unwrap_or(label);
        self.encoding = Encoding::for_label(name.as_bytes())
            .ok_or_else(|| format!("unknown encoding: {label}"))?;
        self.bom = name.len() != label.len() || is_utf16(self.encoding);
        Ok(self)
    }
}

fn is_utf16(encoding: &'static Encoding) -> bool {
    encoding == UTF_16LE || encoding == UTF_16BE
}

/// UTF-16 without a BOM: mostly-Latin text leaves a NUL in every other byte.
fn utf16_by_nuls(bytes: &[u8]) -> Option<&'static Encoding> {
    let sample = &bytes[..bytes.len().min(4096) & !1]; // whole code units
    if sample.len() < 4 {
        return None;
    }
    let pairs = sample.len() / 2;
    let high = sample.iter().step_by(2).filter(|&&b| b == 0).count();
    let low = sample.iter().skip(1).step_by(2).filter(|&&b| b == 0).count();
    let encoding = if low * 10 > pairs * 4 && high * 50 < pairs {
        UTF_16LE
    } else if high * 10 > pairs * 4 && low * 50 < pairs {
        UTF_16BE
    } else {
        return None;
    };
    // binaries are full of NULs too, but not of nothing-but-readable text
    let (text, failed) = encoding.decode_without_bom_handling(sample);
    (!failed && !has_binary_bytes(text.as_bytes())).then_some(encoding)
}

/// Control bytes no text encoding uses in practice. Tab, line breaks, form
/// feed, and ESC (ISO-2022-JP, terminal logs) are all legitimate.
fn has_binary_bytes(bytes: &[u8]) -> bool {
    bytes.iter().any(|&b| b < 0x20 && !matches!(b, 0x09 | 0x0a | 0x0b | 0x0c | 0x0d | 0x1a | 0x1b))
}

/// Do a file's first bytes look like text in *some* encoding?
pub fn looks_like_text(chunk: &[u8]) -> bool {
    Encoding::for_bom(chunk).is_some()
        || utf16_by_nuls(chunk).is_some()
        || !has_binary_bytes(chunk)
}

fn detect(bytes: &[u8]) -> Result<(&'static Encoding, bool), String> {
    if let Some((encoding, _)) = Encoding::for_bom(bytes) {
        return Ok((encoding, true));
    }
    if let Some(encoding) = utf16_by_nuls(bytes) {
        return Ok((encoding, false));
    }
    if std::str::from_utf8(bytes).is_ok() {
        return Ok((UTF_8, false));
    }
    if has_binary_bytes(bytes) {
        return Err("looks like a binary file, not text".into());
    }
    let mut detector = chardetng::EncodingDetector::new(chardetng::Iso2022JpDetection::Allow);
    detector.feed(bytes, true);
    let guess = detector.guess(None, chardetng::Utf8Detection::Deny);
    // a wrong guess that can't represent the bytes would lose them on save;
    // windows-1252 maps every byte, so it always round-trips
    let (_, failed) = guess.decode_without_bom_handling(bytes);
    Ok((if failed { WINDOWS_1252 } else { guess }, false))
}

/// Decode a file. `forced` is an encoding the user picked over our guess.
/// Never lossy: bytes the encoding can't represent are an error, because the
/// next autosave would write the damage back.
pub fn decode(bytes: &[u8], forced: Option<&str>) -> Result<(String, Format), String> {
    let (encoding, bom) = match forced {
        Some(label) => {
            let wanted = Format::default().with_label(label)?.encoding;
            (wanted, Encoding::for_bom(bytes).is_some_and(|(e, _)| e == wanted))
        }
        None => detect(bytes)?,
    };
    let body = match Encoding::for_bom(bytes) {
        Some((_, len)) if bom => &bytes[len..],
        _ => bytes,
    };
    let (text, failed) = encoding.decode_without_bom_handling(body);
    if failed {
        return Err(format!("is not valid {} text", encoding.name()));
    }
    let eol = Eol::of(&text);
    let text = if text.contains('\r') {
        text.replace("\r\n", "\n").replace('\r', "\n")
    } else {
        text.into_owned()
    };
    Ok((text, Format { encoding, bom, eol }))
}

/// Encode for disk, or None when the text has characters the encoding lacks.
pub fn encode(text: &str, format: &Format) -> Option<Vec<u8>> {
    let text = match format.eol {
        Eol::Lf => std::borrow::Cow::Borrowed(text),
        Eol::CrLf => text.replace('\n', "\r\n").into(),
        Eol::Cr => text.replace('\n', "\r").into(),
    };
    if is_utf16(format.encoding) {
        let big = format.encoding == UTF_16BE;
        let bom = format.bom.then_some(0xfeff);
        return Some(
            bom.into_iter()
                .chain(text.encode_utf16())
                .flat_map(|unit| if big { unit.to_be_bytes() } else { unit.to_le_bytes() })
                .collect(),
        );
    }
    let (bytes, _, unmappable) = format.encoding.encode(&text);
    if unmappable {
        return None;
    }
    let mut out = if format.bom { vec![0xef, 0xbb, 0xbf] } else { vec![] };
    out.extend_from_slice(&bytes);
    Some(out)
}

// ------------------------------------------------------- per-path memory

static FORMATS: LazyLock<Mutex<HashMap<PathBuf, Format>>> = LazyLock::new(Default::default);

pub fn remember(path: &Path, format: Format) {
    FORMATS.lock().unwrap().insert(path.to_path_buf(), format);
}

/// The format to save `path` in: what it was read as, else what is on disk
/// (it may have been renamed since), else plain UTF-8.
pub fn format_for(path: &Path) -> Format {
    if let Some(format) = FORMATS.lock().unwrap().get(path) {
        return *format;
    }
    std::fs::read(path)
        .ok()
        .and_then(|bytes| decode(&bytes, None).ok())
        .map(|(_, format)| format)
        .unwrap_or_default()
}

/// Any text file's contents, decoded; for search and indexing.
pub fn read_text(path: &Path) -> Option<String> {
    let bytes = std::fs::read(path).ok()?;
    decode(&bytes, None).ok().map(|(text, _)| text)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Decoding then encoding must reproduce the file byte for byte.
    fn round_trip(bytes: &[u8], label: &str, eol: Eol) -> String {
        let (text, format) = decode(bytes, None).unwrap();
        assert_eq!((format.label().as_str(), format.eol), (label, eol));
        assert_eq!(encode(&text, &format).unwrap(), bytes);
        assert!(!text.contains('\r') && !text.starts_with('\u{feff}'));
        text
    }

    fn utf16(text: &str, big: bool, bom: bool) -> Vec<u8> {
        let format = Format { encoding: if big { UTF_16BE } else { UTF_16LE }, bom, eol: Eol::Lf };
        encode(text, &format).unwrap()
    }

    #[test]
    fn files_round_trip_byte_for_byte() {
        round_trip("naïve — 日本語\n".as_bytes(), "UTF-8", Eol::Lf);
        round_trip(b"one\r\ntwo\r\n", "UTF-8", Eol::CrLf);
        round_trip(b"one\rtwo\r", "UTF-8", Eol::Cr);
        round_trip(b"\xef\xbb\xbfhello\r\n", "UTF-8 BOM", Eol::CrLf);
        round_trip(b"", "UTF-8", Eol::Lf);
        for (big, label) in [(false, "UTF-16LE"), (true, "UTF-16BE")] {
            for bom in [false, true] {
                let text = round_trip(&utf16("Dear diary,\nit is é.\n", big, bom), label, Eol::Lf);
                assert_eq!(text, "Dear diary,\nit is é.\n");
            }
        }
    }

    #[test]
    fn legacy_encodings_are_recognised() {
        let latin = b"Le caf\xe9 \xe9tait ferm\xe9, \x93bien s\xfbr\x94.\r\n";
        assert_eq!(
            round_trip(latin, "windows-1252", Eol::CrLf),
            "Le café était fermé, “bien sûr”.\n"
        );
        let japanese = "吾輩は猫である。名前はまだ無い。どこで生れたかとんと見当がつかぬ。\n";
        let (bytes, _, _) = encoding_rs::SHIFT_JIS.encode(japanese);
        assert_eq!(round_trip(&bytes, "Shift_JIS", Eol::Lf), japanese);
    }

    #[test]
    fn unmappable_text_is_reported() {
        let format = Format { encoding: WINDOWS_1252, ..Default::default() };
        assert!(encode("café", &format).is_some());
        assert!(encode("猫", &format).is_none());
    }

    #[test]
    fn binaries_are_refused() {
        assert!(decode(&[0x89, b'P', b'N', b'G', 0, 1, 2, 0xff], None).is_err());
        assert!(!looks_like_text(&[0x00, 0x01, 0x02, 0xff, 0xfe]));
    }

    #[test]
    fn a_wrong_forced_encoding_never_loses_bytes() {
        assert!(decode(b"caf\xe9", Some("UTF-8")).is_err());
        assert_eq!(decode(b"caf\xe9", Some("windows-1251")).unwrap().0, "cafй");
    }
}
