//! Straight-to-file PDF export.
//!
//! Linux only: WebKitGTK can print a document to a PDF with no dialog. The
//! page is laid out in an off-screen web view of its own, with scripting off
//! and no access to the app. Elsewhere the frontend falls back to the system
//! print dialog, which has "Save as PDF".
//!
//! Printing to paper on Linux sends that same PDF to CUPS (`print_pdf`). The
//! GTK print dialog is still there for a printer's rarer options (`print_html`);
//! `window.print()` would print the whole app window rather than the document.

use serde::{Deserialize, Serialize};

/// The sheet a document is laid out on.
#[derive(Clone, Debug, Deserialize)]
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
pub struct Page {
    /// "letter", "legal", "a4" or "a5"
    paper: String,
    /// millimetres, all round
    margin: f64,
    #[serde(default)]
    landscape: bool,
    /// page numbers at the foot: "none", "page" (3) or "total" (3 / 12)
    #[serde(default)]
    numbers: String,
}

#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
impl Page {
    /// Paper name for GTK and CUPS (PWG 5101.1), and its portrait size in points.
    fn sheet(&self) -> (&'static str, &'static str, f32, f32) {
        match self.paper.as_str() {
            "legal" => ("na_legal", "na_legal_8.5x14in", 612.0, 1008.0),
            "a4" => ("iso_a4", "iso_a4_210x297mm", 595.28, 841.89),
            "a5" => ("iso_a5", "iso_a5_148x210mm", 419.53, 595.28),
            _ => ("na_letter", "na_letter_8.5x11in", 612.0, 792.0),
        }
    }
}

/// Lay out `html` (self-contained) on `page` into the file `dest`.
#[tauri::command]
pub async fn export_pdf(
    app: tauri::AppHandle,
    html: String,
    dest: String,
    page: Page,
) -> Result<(), String> {
    write_pdf(&app, html, dest, page).await
}

/// The PDF `export_pdf` would write, as bytes, for the export preview.
#[tauri::command]
pub async fn preview_pdf(
    app: tauri::AppHandle,
    html: String,
    page: Page,
) -> Result<tauri::ipc::Response, String> {
    let temp = TempPdf::new()?;
    write_pdf(&app, html, temp.path(), page).await?;
    std::fs::read(temp.path()).map(tauri::ipc::Response::new).map_err(|e| e.to_string())
}

/// Print the PDF `export_pdf` would write: what the preview showed is what
/// comes out, on the printer and with the options chosen there.
#[tauri::command]
pub async fn print_pdf(
    app: tauri::AppHandle,
    html: String,
    page: Page,
    job: cups::Job,
) -> Result<(), String> {
    let temp = TempPdf::new()?;
    let media = page.sheet().1;
    write_pdf(&app, html, temp.path(), page).await?;
    tauri::async_runtime::spawn_blocking(move || cups::print(&job, media, &temp.path()))
        .await
        .map_err(|e| e.to_string())?
}

/// The printers this machine knows, for the preview's printer list.
#[tauri::command]
pub async fn list_printers() -> Result<Vec<cups::Printer>, String> {
    tauri::async_runtime::spawn_blocking(cups::printers).await.map_err(|e| e.to_string())
}

/// What one printer can do. Separate from the list: a network printer may
/// have to be asked, and one that is switched off takes its time.
#[tauri::command]
pub async fn printer_features(name: String) -> Result<cups::Features, String> {
    tauri::async_runtime::spawn_blocking(move || cups::features(&name))
        .await
        .map_err(|e| e.to_string())
}

/// A PDF in a directory only this user can read, gone when dropped.
struct TempPdf(std::path::PathBuf);

impl TempPdf {
    fn new() -> Result<Self, String> {
        use std::sync::atomic::{AtomicU32, Ordering};
        static NEXT: AtomicU32 = AtomicU32::new(0);
        let dir = std::env::temp_dir().join(format!(
            "text-pdf-{}-{}-{:08x}",
            std::process::id(),
            NEXT.fetch_add(1, Ordering::Relaxed),
            rand::random::<u32>()
        ));
        let mut builder = std::fs::DirBuilder::new();
        #[cfg(unix)]
        std::os::unix::fs::DirBuilderExt::mode(&mut builder, 0o700);
        builder.create(&dir).map_err(|e| e.to_string())?;
        Ok(Self(dir))
    }

    fn path(&self) -> String {
        self.0.join("document.pdf").to_string_lossy().into_owned()
    }
}

impl Drop for TempPdf {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

async fn write_pdf(
    app: &tauri::AppHandle,
    html: String,
    dest: String,
    page: Page,
) -> Result<(), String> {
    #[cfg(target_os = "linux")]
    {
        let (tx, rx) = std::sync::mpsc::channel();
        let (target, layout) = (dest.clone(), page.clone());
        app.run_on_main_thread(move || linux::print(&html, &target, &layout, tx))
            .map_err(|e| e.to_string())?;
        tauri::async_runtime::spawn_blocking(move || {
            rx.recv_timeout(std::time::Duration::from_secs(120))
                .unwrap_or_else(|_| Err("timed out laying out the PDF".into()))?;
            // the print backend reports success even when it wrote nothing
            match std::fs::metadata(&dest) {
                Ok(meta) if meta.len() > 0 => {}
                _ => return Err(format!("nothing was written to {dest}")),
            }
            stamp::page_numbers(&dest, &page)
        })
        .await
        .map_err(|e| e.to_string())?
    }
    #[cfg(not(target_os = "linux"))]
    {
        let _ = (app, html, dest, page);
        Err("direct PDF export is not available on this platform".into())
    }
}

/// Show the system print dialog for `html` (self-contained), starting on
/// `page`. Resolves to `true` once it is sent to the printer, `false` if
/// cancelled. The dialog prints the document itself, so no page numbers.
#[tauri::command]
pub async fn print_html(
    window: tauri::WebviewWindow,
    html: String,
    page: Page,
) -> Result<bool, String> {
    #[cfg(target_os = "linux")]
    {
        let (tx, rx) = std::sync::mpsc::channel();
        let main = window.clone();
        window
            .run_on_main_thread(move || {
                linux::print_dialog(&html, &page, main.gtk_window().ok(), tx)
            })
            .map_err(|e| e.to_string())?;
        tauri::async_runtime::spawn_blocking(move || {
            // the dialog can sit open for as long as the user likes
            rx.recv().unwrap_or_else(|_| Err("the print job went away".into()))
        })
        .await
        .map_err(|e| e.to_string())?
    }
    #[cfg(not(target_os = "linux"))]
    {
        let _ = (window, html, page);
        Err("native printing is not available on this platform".into())
    }
}

/// Talking to CUPS through its own command-line tools.
///
/// The GTK dialog is not enough: it greys out two-sided printing whenever the
/// printer's description says the duplex unit is "not installed", which is the
/// untouched default for many generic drivers. Browsers ignore that, and so
/// does this.
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
pub mod cups {
    use super::{Deserialize, Serialize};
    use std::process::{Command, Stdio};
    use std::time::Duration;

    #[derive(Serialize, Debug, PartialEq)]
    pub struct Printer {
        pub name: String,
        pub default: bool,
    }

    #[derive(Serialize, Debug, Default, PartialEq)]
    pub struct Features {
        /// can print on both sides by itself
        pub duplex: bool,
        /// what it does unasked: "one-sided", "two-sided-long-edge"…
        pub sides: String,
        pub color: bool,
    }

    #[derive(Deserialize, Debug, Default)]
    #[serde(rename_all = "camelCase")]
    pub struct Job {
        pub printer: String,
        pub title: String,
        pub copies: u32,
        /// "one-sided", "two-sided-long-edge", "two-sided-short-edge", or "" to
        /// leave it to the printer
        pub sides: String,
        /// "1-3,5", or "" for all
        pub pages: String,
        /// pages on each side of a sheet
        pub per_side: u32,
        /// black and white on a colour printer
        pub gray: bool,
    }

    /// By full path first: other programs are called `lp` too, and one in
    /// ~/.local/bin comes before CUPS's on PATH.
    fn tool(name: &str) -> Command {
        let path = ["/usr/bin", "/usr/local/bin", "/run/current-system/sw/bin"]
            .iter()
            .map(|dir| std::path::Path::new(dir).join(name))
            .find(|p| p.exists())
            .unwrap_or_else(|| name.into());
        let mut cmd = Command::new(path);
        cmd.env("LC_ALL", "C").stdin(Stdio::null());
        cmd
    }

    /// Standard output, or "" when the tool is missing, fails or hangs.
    fn ask(name: &str, args: &[&str]) -> String {
        let mut cmd = tool(name);
        cmd.args(args);
        let (tx, rx) = std::sync::mpsc::channel();
        std::thread::spawn(move || {
            let _ = tx.send(cmd.output());
        });
        match rx.recv_timeout(Duration::from_secs(15)) {
            Ok(Ok(out)) => String::from_utf8_lossy(&out.stdout).into_owned(),
            _ => String::new(),
        }
    }

    pub fn printers() -> Vec<Printer> {
        if !cfg!(target_os = "linux") {
            return vec![];
        }
        parse_printers(&ask("lpstat", &["-e"]), &ask("lpstat", &["-d"]))
    }

    pub(super) fn parse_printers(names: &str, default: &str) -> Vec<Printer> {
        let default = default.split_once("destination: ").map_or("", |(_, name)| name.trim());
        names
            .lines()
            .map(str::trim)
            .filter(|name| !name.is_empty())
            .map(|name| Printer { name: name.into(), default: name == default })
            .collect()
    }

    pub fn features(printer: &str) -> Features {
        if !cfg!(target_os = "linux") {
            return Features::default();
        }
        parse_features(&ask("lpoptions", &["-p", printer, "-l"]))
    }

    /// Lines read `Duplex/2-Sided Printing: None *DuplexNoTumble DuplexTumble`,
    /// the star marking the printer's default.
    pub(super) fn parse_features(options: &str) -> Features {
        let mut found = Features::default();
        for line in options.lines() {
            let Some((head, choices)) = line.split_once(": ") else { continue };
            let key = head.split('/').next().unwrap_or("").to_ascii_lowercase();
            if key.ends_with("duplex") || key == "sides" {
                let long = |c: &str| c.ends_with("NoTumble") || c == "two-sided-long-edge";
                let short = |c: &str| !long(c) && (c.ends_with("Tumble") || c == "two-sided-short-edge");
                let bare = |c: &str| long(c.trim_start_matches('*'));
                if !choices.split_whitespace().any(bare) {
                    continue;
                }
                found.duplex = true;
                let set = choices.split_whitespace().find_map(|c| c.strip_prefix('*')).unwrap_or("");
                found.sides = if long(set) {
                    "two-sided-long-edge"
                } else if short(set) {
                    "two-sided-short-edge"
                } else {
                    "one-sided"
                }
                .into();
            } else if matches!(key.as_str(), "colormodel" | "print-color-mode" | "colormode") {
                let choices = choices.to_ascii_lowercase();
                found.color = ["rgb", "cmy", "color"].iter().any(|c| choices.contains(c));
            }
        }
        found
    }

    pub(super) fn arguments(job: &Job, media: &str) -> Result<Vec<String>, String> {
        if job.printer.is_empty() || job.printer.starts_with('-') {
            return Err("no printer chosen".into());
        }
        if !job.pages.chars().all(|c| c.is_ascii_digit() || c == '-' || c == ',') {
            return Err(format!("can't read the page range “{}”", job.pages));
        }
        let title = if job.title.is_empty() { "document" } else { &job.title };
        let mut args: Vec<String> = vec![
            "-d".into(),
            job.printer.clone(),
            "-n".into(),
            job.copies.clamp(1, 999).to_string(),
            "-t".into(),
            title.into(),
        ];
        if !job.pages.is_empty() {
            args.extend(["-P".into(), job.pages.clone()]);
        }
        let mut option = |o: String| args.extend(["-o".into(), o]);
        option(format!("media={media}"));
        option("Collate=True".into());
        if matches!(job.per_side, 2 | 4) {
            option(format!("number-up={}", job.per_side));
        } else {
            // actual size: the margins are ours, not to be shrunk to the printer's
            option("print-scaling=none".into());
        }
        if matches!(job.sides.as_str(), "one-sided" | "two-sided-long-edge" | "two-sided-short-edge") {
            option(format!("sides={}", job.sides));
        }
        if job.gray {
            option("print-color-mode=monochrome".into());
        }
        Ok(args)
    }

    /// Hand `file` to the print queue. CUPS has its own copy once this returns.
    pub fn print(job: &Job, media: &str, file: &str) -> Result<(), String> {
        let out = tool("lp")
            .args(arguments(job, media)?)
            .arg("--")
            .arg(file)
            .output()
            .map_err(|e| format!("could not run lp, CUPS's print command: {e}"))?;
        if out.status.success() {
            return Ok(());
        }
        let why = String::from_utf8_lossy(&out.stderr);
        Err(why.trim().trim_start_matches("lp: ").to_string())
    }
}

/// Page numbers. WebKitGTK ignores CSS `@page` margin boxes, so they are
/// written into the finished file.
#[cfg(target_os = "linux")]
mod stamp {
    use super::Page;
    use lopdf::{dictionary, Dictionary, Document, Object, Stream};

    const SIZE: f32 = 9.0;

    /// Width of `text` (digits, spaces and slashes) in Times, in points.
    fn width(text: &str) -> f32 {
        text.chars()
            .map(|c| match c {
                ' ' => 0.25,
                '/' => 0.278,
                _ => 0.5,
            })
            .sum::<f32>()
            * SIZE
    }

    pub fn page_numbers(file: &str, page: &Page) -> Result<(), String> {
        if !matches!(page.numbers.as_str(), "page" | "total") {
            return Ok(());
        }
        let mut doc = Document::load(file).map_err(|e| e.to_string())?;
        stamp(&mut doc, page).map_err(|e| format!("could not number the pages: {e}"))?;
        doc.save(file).map_err(|e| e.to_string())?;
        Ok(())
    }

    fn stamp(doc: &mut Document, page: &Page) -> lopdf::Result<()> {
        let (_, _, short, long) = page.sheet();
        let across = if page.landscape { long } else { short };
        // the middle of the bottom margin
        let y = page.margin as f32 * 72.0 / 25.4 / 2.0 - SIZE / 3.0;
        let font = doc.add_object(dictionary! {
            "Type" => "Font", "Subtype" => "Type1", "BaseFont" => "Times-Roman",
        });
        // the page's own drawing leaves its coordinate system behind: fence it in
        let open = doc.add_object(Stream::new(Dictionary::new(), b"q\n".to_vec()));
        let pages = doc.get_pages();
        let total = pages.len();
        for (n, id) in pages {
            let text = if page.numbers == "total" { format!("{n} / {total}") } else { n.to_string() };
            let x = (across - width(&text)) / 2.0;
            let close = doc.add_object(Stream::new(
                Dictionary::new(),
                format!("\nQ q 0.27 g BT /TextFoot {SIZE} Tf {x:.2} {y:.2} Td ({text}) Tj ET Q\n").into_bytes(),
            ));
            let dict = doc.get_object(id)?.as_dict()?;
            let drawing = match dict.get(b"Contents") {
                Ok(Object::Array(parts)) => parts.clone(),
                Ok(Object::Reference(r)) => match doc.get_object(*r)? {
                    Object::Array(parts) => parts.clone(),
                    _ => vec![Object::Reference(*r)],
                },
                _ => vec![],
            };
            let mut contents = vec![Object::Reference(open)];
            contents.extend(drawing);
            contents.push(Object::Reference(close));

            // a private copy of the resources, which pages may share or inherit
            let (own, inherited) = doc.get_page_resources(id)?;
            let mut resources = match own {
                Some(d) => d.clone(),
                None => match inherited.first() {
                    Some(r) => doc.get_dictionary(*r)?.clone(),
                    None => Dictionary::new(),
                },
            };
            let mut fonts = match resources.get(b"Font") {
                Ok(Object::Dictionary(d)) => d.clone(),
                Ok(Object::Reference(r)) => doc.get_dictionary(*r)?.clone(),
                _ => Dictionary::new(),
            };
            fonts.set("TextFoot", Object::Reference(font));
            resources.set("Font", fonts);

            let dict = doc.get_object_mut(id)?.as_dict_mut()?;
            dict.set("Contents", contents);
            dict.set("Resources", resources);
        }
        Ok(())
    }
}

#[cfg(target_os = "linux")]
mod linux {
    use super::Page;
    use gtk::glib;
    use std::cell::RefCell;
    use std::rc::Rc;
    use std::sync::mpsc::Sender;
    use webkit2gtk::{
        LoadEvent, PrintOperation, PrintOperationExt, PrintOperationResponse, SettingsExt, WebView, WebViewExt,
    };

    /// What has to outlive the asynchronous print; dropped when it finishes.
    type Job = Rc<RefCell<Option<(WebView, Option<PrintOperation>)>>>;

    /// An off-screen view for laying out a document: no scripts, no app access.
    fn layout_view() -> WebView {
        let view = WebView::new();
        if let Some(settings) = WebViewExt::settings(&view) {
            settings.set_enable_javascript(false);
            settings.set_print_backgrounds(true); // ==highlights==, code blocks
        }
        view
    }

    fn page_setup(page: &Page) -> gtk::PageSetup {
        let setup = gtk::PageSetup::new();
        setup.set_paper_size_and_default_margins(&gtk::PaperSize::new(Some(page.sheet().0)));
        if page.landscape {
            setup.set_orientation(gtk::PageOrientation::Landscape);
        }
        setup.set_top_margin(page.margin, gtk::Unit::Mm);
        setup.set_bottom_margin(page.margin, gtk::Unit::Mm);
        setup.set_left_margin(page.margin, gtk::Unit::Mm);
        setup.set_right_margin(page.margin, gtk::Unit::Mm);
        setup
    }

    thread_local! {
        /// The last dialog's choices (printer, copies…), offered again next time.
        static LAST_SETTINGS: RefCell<Option<gtk::PrintSettings>> = const { RefCell::new(None) };
    }

    pub fn print_dialog(
        html: &str,
        page: &Page,
        parent: Option<gtk::ApplicationWindow>,
        done: Sender<Result<bool, String>>,
    ) {
        let view = layout_view();
        let page = page_setup(page);
        let job: Job = Rc::new(RefCell::new(Some((view.clone(), None))));
        view.connect_load_changed(move |view, event| {
            if event != LoadEvent::Finished {
                return;
            }
            let op = PrintOperation::new(view);
            op.set_page_setup(&page);
            if let Some(settings) = LAST_SETTINGS.with_borrow(|s| s.clone()) {
                op.set_print_settings(&settings);
            }
            let failed = Rc::new(RefCell::new(None::<String>));
            op.connect_failed({
                let failed = failed.clone();
                move |_, error| *failed.borrow_mut() = Some(error.to_string())
            });
            op.connect_finished({
                let (job, done) = (job.clone(), done.clone());
                move |_| {
                    let _ = done.send(failed.borrow_mut().take().map_or(Ok(true), Err));
                    let job = job.clone();
                    glib::idle_add_local_once(move || drop(job.borrow_mut().take()));
                }
            });
            if let Some(slot) = job.borrow_mut().as_mut() {
                slot.1 = Some(op.clone());
            }
            // the dialog runs its own loop: not from inside this signal handler
            let (job, done, parent) = (job.clone(), done.clone(), parent.clone());
            glib::idle_add_local_once(move || {
                match op.run_dialog(parent.as_ref()) {
                    PrintOperationResponse::Print => {
                        LAST_SETTINGS.with_borrow_mut(|s| *s = op.print_settings());
                        // `finished` reports the outcome and releases the job
                    }
                    _ => {
                        let _ = done.send(Ok(false));
                        drop(job.borrow_mut().take());
                    }
                }
            });
        });
        view.load_html(html, None);
    }

    pub fn print(html: &str, dest: &str, page: &Page, done: Sender<Result<(), String>>) {
        let view = layout_view();

        let uri = match glib::filename_to_uri(dest, None) {
            Ok(uri) => uri,
            Err(e) => return drop(done.send(Err(e.to_string()))),
        };
        let options = gtk::PrintSettings::new();
        // GTK names its PDF "printer" in the user's language
        options.set_printer(&glib::dgettext(Some("gtk30"), "Print to File"));
        options.set("output-uri", Some(uri.as_str()));
        options.set("output-file-format", Some("pdf"));

        let page = page_setup(page);

        let job: Job = Rc::new(RefCell::new(Some((view.clone(), None))));
        view.connect_load_changed(move |view, event| {
            if event != LoadEvent::Finished {
                return;
            }
            let op = PrintOperation::new(view);
            op.set_print_settings(&options);
            op.set_page_setup(&page);
            let failed = Rc::new(RefCell::new(None::<String>));
            op.connect_failed({
                let failed = failed.clone();
                move |_, error| *failed.borrow_mut() = Some(error.to_string())
            });
            op.connect_finished({
                let (job, done) = (job.clone(), done.clone());
                move |_| {
                    let _ = done.send(failed.borrow_mut().take().map_or(Ok(()), Err));
                    // not from inside its own signal handler
                    let job = job.clone();
                    glib::idle_add_local_once(move || drop(job.borrow_mut().take()));
                }
            });
            if let Some(slot) = job.borrow_mut().as_mut() {
                slot.1 = Some(op.clone());
            }
            op.print();
        });
        view.load_html(html, None);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn printers_and_the_default() {
        let list = cups::parse_printers("Laser\nInk_Jet\n", "system default destination: Ink_Jet\n");
        assert_eq!(list.len(), 2);
        assert!(!list[0].default && list[1].default && list[1].name == "Ink_Jet");
        assert!(!cups::parse_printers("Laser\n", "no system default destination\n")[0].default);
        assert!(cups::parse_printers("", "").is_empty());
    }

    #[test]
    fn duplex_counts_even_if_the_unit_is_marked_missing() {
        let f = cups::parse_features(
            "PageSize/Media Size: *Letter A4\n\
             Duplex/2-Sided Printing: None *DuplexNoTumble DuplexTumble\n\
             Option1/Duplexer: *False True\n",
        );
        assert_eq!(f, cups::Features { duplex: true, sides: "two-sided-long-edge".into(), color: false });
        let f = cups::parse_features("Duplex/2-Sided: *None DuplexTumble DuplexNoTumble\nColorModel/Color: Gray *RGB\n");
        assert_eq!(f, cups::Features { duplex: true, sides: "one-sided".into(), color: true });
        assert_eq!(cups::parse_features("Duplex/Duplex: *None\nColorModel/Color: *Gray\n"), cups::Features::default());
    }

    #[test]
    fn job_as_the_preview_sends_it() {
        let job: cups::Job = serde_json::from_str(
            r#"{"printer":"L","title":"n","copies":3,"sides":"two-sided-short-edge","pages":"","perSide":2,"gray":true}"#,
        )
        .unwrap();
        let args = cups::arguments(&job, "m").unwrap().join(" ");
        assert!(args.contains("-n 3") && args.contains("number-up=2"), "{args}");
        assert!(args.contains("sides=two-sided-short-edge") && args.contains("monochrome"), "{args}");
    }

    #[test]
    fn job_arguments() {
        let job = cups::Job {
            printer: "Laser".into(),
            title: "My note".into(),
            copies: 2,
            sides: "two-sided-long-edge".into(),
            pages: "1-3,5".into(),
            per_side: 1,
            gray: false,
        };
        let args = cups::arguments(&job, "iso_a4_210x297mm").unwrap().join(" ");
        assert_eq!(
            args,
            "-d Laser -n 2 -t My note -P 1-3,5 -o media=iso_a4_210x297mm -o Collate=True \
             -o print-scaling=none -o sides=two-sided-long-edge"
        );
        assert!(cups::arguments(&cups::Job::default(), "x").is_err());
        assert!(cups::arguments(&cups::Job { printer: "L".into(), pages: "1 -o x".into(), ..Default::default() }, "x").is_err());
    }

    /// Lays out a real document, so it needs a display:
    /// `TEXT_PDF_IN=a.html TEXT_PDF_OUT=a.pdf TEXT_PDF_PAGE='{…}' cargo test real_pdf -- --ignored`
    #[cfg(target_os = "linux")]
    #[test]
    #[ignore]
    fn real_pdf() {
        gtk::init().unwrap();
        let env = |k: &str, or: &str| std::env::var(k).unwrap_or_else(|_| or.into());
        let html = std::fs::read_to_string(env("TEXT_PDF_IN", "")).unwrap();
        let dest = env("TEXT_PDF_OUT", "");
        let sheet = env("TEXT_PDF_PAGE", r#"{"paper":"letter","margin":20,"numbers":"total"}"#);
        let page: Page = serde_json::from_str(&sheet).unwrap();
        let (tx, rx) = std::sync::mpsc::channel();
        linux::print(&html, &dest, &page, tx);
        let result = loop {
            if let Ok(r) = rx.try_recv() {
                break r;
            }
            gtk::main_iteration();
        };
        result.unwrap();
        stamp::page_numbers(&dest, &page).unwrap();
    }
}
