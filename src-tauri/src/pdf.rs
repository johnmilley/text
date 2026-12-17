//! Straight-to-file PDF export.
//!
//! Linux only: WebKitGTK can print a document to a PDF with no dialog. The
//! page is laid out in an off-screen web view of its own, with scripting off
//! and no access to the app. Elsewhere the frontend falls back to the system
//! print dialog, which has "Save as PDF".
//!
//! Printing to paper goes through the same off-screen view on Linux, with the
//! GTK print dialog (CUPS printers) in front of it; `window.print()` there
//! would print the whole app window rather than the document.

/// Page margin when the frontend doesn't name one.
const DEFAULT_MARGIN_MM: f64 = 20.0;

/// Lay out `html` (self-contained) on `paper` ("letter" or "a4") into `dest`,
/// with `margin` millimetres all round.
#[tauri::command]
pub async fn export_pdf(
    app: tauri::AppHandle,
    html: String,
    dest: String,
    paper: String,
    margin: Option<f64>,
) -> Result<(), String> {
    write_pdf(&app, html, dest, paper, margin.unwrap_or(DEFAULT_MARGIN_MM)).await
}

/// The PDF `export_pdf` would write, as bytes, for the export preview.
#[tauri::command]
pub async fn preview_pdf(
    app: tauri::AppHandle,
    html: String,
    paper: String,
    margin: Option<f64>,
) -> Result<tauri::ipc::Response, String> {
    use std::sync::atomic::{AtomicU32, Ordering};
    static NEXT: AtomicU32 = AtomicU32::new(0);
    let dest = std::env::temp_dir().join(format!(
        "text-preview-{}-{}.pdf",
        std::process::id(),
        NEXT.fetch_add(1, Ordering::Relaxed)
    ));
    let dest_str = dest.to_string_lossy().into_owned();
    let margin = margin.unwrap_or(DEFAULT_MARGIN_MM);
    let written = write_pdf(&app, html, dest_str, paper, margin).await;
    let bytes = written.and_then(|()| std::fs::read(&dest).map_err(|e| e.to_string()));
    let _ = std::fs::remove_file(&dest);
    bytes.map(tauri::ipc::Response::new)
}

async fn write_pdf(
    app: &tauri::AppHandle,
    html: String,
    dest: String,
    paper: String,
    margin: f64,
) -> Result<(), String> {
    #[cfg(target_os = "linux")]
    {
        let (tx, rx) = std::sync::mpsc::channel();
        let target = dest.clone();
        app.run_on_main_thread(move || linux::print(&html, &target, &paper, margin, tx))
            .map_err(|e| e.to_string())?;
        let result = tauri::async_runtime::spawn_blocking(move || {
            rx.recv_timeout(std::time::Duration::from_secs(120))
                .unwrap_or_else(|_| Err("timed out laying out the PDF".into()))
        })
        .await
        .map_err(|e| e.to_string())?;
        // the print backend reports success even when it wrote nothing
        result.and_then(|()| match std::fs::metadata(&dest) {
            Ok(meta) if meta.len() > 0 => Ok(()),
            _ => Err(format!("nothing was written to {dest}")),
        })
    }
    #[cfg(not(target_os = "linux"))]
    {
        let _ = (app, html, dest, paper, margin);
        Err("direct PDF export is not available on this platform".into())
    }
}

/// Show the print dialog for `html` (self-contained), starting on `paper`.
/// Resolves to `true` once it is sent to the printer, `false` if cancelled.
#[tauri::command]
pub async fn print_html(
    window: tauri::WebviewWindow,
    html: String,
    paper: String,
    margin: Option<f64>,
) -> Result<bool, String> {
    #[cfg(target_os = "linux")]
    {
        let (tx, rx) = std::sync::mpsc::channel();
        let main = window.clone();
        window
            .run_on_main_thread(move || {
                let margin = margin.unwrap_or(DEFAULT_MARGIN_MM);
                linux::print_dialog(&html, &paper, margin, main.gtk_window().ok(), tx)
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
        let _ = (window, html, paper, margin);
        Err("native printing is not available on this platform".into())
    }
}

#[cfg(target_os = "linux")]
mod linux {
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

    fn page_setup(paper: &str, margin_mm: f64) -> gtk::PageSetup {
        let page = gtk::PageSetup::new();
        let name = if paper == "a4" { "iso_a4" } else { "na_letter" };
        page.set_paper_size_and_default_margins(&gtk::PaperSize::new(Some(name)));
        page.set_top_margin(margin_mm, gtk::Unit::Mm);
        page.set_bottom_margin(margin_mm, gtk::Unit::Mm);
        page.set_left_margin(margin_mm, gtk::Unit::Mm);
        page.set_right_margin(margin_mm, gtk::Unit::Mm);
        page
    }

    thread_local! {
        /// The last dialog's choices (printer, copies…), offered again next time.
        static LAST_SETTINGS: RefCell<Option<gtk::PrintSettings>> = const { RefCell::new(None) };
    }

    pub fn print_dialog(
        html: &str,
        paper: &str,
        margin_mm: f64,
        parent: Option<gtk::ApplicationWindow>,
        done: Sender<Result<bool, String>>,
    ) {
        let view = layout_view();
        let page = page_setup(paper, margin_mm);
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

    pub fn print(html: &str, dest: &str, paper: &str, margin_mm: f64, done: Sender<Result<(), String>>) {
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

        let page = page_setup(paper, margin_mm);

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
