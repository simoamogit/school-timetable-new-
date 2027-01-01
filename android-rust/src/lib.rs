pub mod app;
pub mod core;

slint::include_modules!();

pub fn run_ui() -> Result<(), slint::PlatformError> {
    let ui = AppWindow::new()?;
    app::bridge::wire_app(&ui);
    ui.run()
}

#[cfg(target_os = "android")]
#[no_mangle]
fn android_main(app: slint::android::AndroidApp) {
    android_logger::init_once(
        android_logger::Config::default()
            .with_max_level(log::LevelFilter::Info)
            .with_tag("OrarioScolastico"),
    );

    std::panic::set_hook(Box::new(|info| {
        log::error!("PANIC: {}", info);
    }));

    log::info!("Avvio android_main...");
    if let Some(dir) = app.internal_data_path() {
        log::info!("Directory dati app: {}", dir.display());
        core::cache::set_data_dir(dir);
    }

    app::platform::set_android_context(app.vm_as_ptr(), app.activity_as_ptr());

    log::info!("Inizializzazione Slint Android...");
    if let Err(e) = slint::android::init(app) {
        log::error!("Errore init Slint Android: {:?}", e);
        return;
    }

    log::info!("Avvio UI...");
    if let Err(e) = run_ui() {
        log::error!("Errore avvio UI: {:?}", e);
    }
}
