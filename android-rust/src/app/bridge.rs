use crate::app::platform::copy_to_clipboard;
use crate::app::state::{AppState, SharedState};
use crate::core::cache::{clear_cached_bundle, load_cached_bundle, load_session, save_cached_bundle, save_session};
use crate::core::dates::{add_days, day_name_it, from_iso, to_iso, today_iso, today_local};
use crate::core::grades::{current_school_period, infer_grade_kind_from_test, normalize_grade_value};
use crate::core::models::{AiMessage, TimetableBundle};
use crate::core::tasks::{compute_reschedule_target, generate_recurring_dates, get_note_subject, is_task};
use crate::AppWindow;
use once_cell::sync::Lazy;
use slint::{ComponentHandle, Timer, TimerMode};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::runtime::Runtime;

static RT: Lazy<Runtime> = Lazy::new(|| {
    tokio::runtime::Builder::new_multi_thread()
        .worker_threads(2)
        .enable_all()
        .build()
        .expect("Errore avvio runtime Tokio")
});

fn show_toast(ui: &AppWindow, msg: &str, is_error: bool) {
    ui.set_toast_text(msg.into());
    ui.set_toast_error(is_error);
}

fn spawn_refresh(ui_weak: slint::Weak<AppWindow>, state: SharedState) {
    let (api, username) = {
        let st = state.lock().unwrap();
        (st.api.clone(), st.session.username.clone().unwrap_or_default())
    };
    if let Some(ui) = ui_weak.upgrade() {
        ui.set_sync_label("Sincronizzazione...".into());
    }

    RT.spawn(async move {
        let res = api.fetch_all().await;
        let _ = slint::invoke_from_event_loop(move || {
            let Some(ui) = ui_weak.upgrade() else { return };
            match res {
                Ok(bundle) => {
                    save_cached_bundle(&username, &bundle);
                    let mut st = state.lock().unwrap();
                    st.bundle = bundle;
                    st.offline_cached = false;
                    st.session.setup_complete = st.bundle.settings.setup_complete;
                    st.session.theme = st.bundle.settings.theme.clone();
                    save_session(&st.session);
                    if st.session.setup_complete {
                        ui.set_screen("main".into());
                    } else {
                        ui.set_screen("setup".into());
                    }
                    st.sync_all_views(&ui);
                    ui.set_sync_label("".into());
                }
                Err(e) => {
                    let mut st = state.lock().unwrap();
                    st.offline_cached = true;
                    ui.set_offline_cached(true);
                    ui.set_sync_label("Offline".into());
                    show_toast(&ui, &format!("Offline: {}", e), true);
                }
            }
        });
    });
}

pub fn wire_app(ui: &AppWindow) {
    let session = load_session();
    let cached = session
        .username
        .as_deref()
        .and_then(load_cached_bundle);
    let has_cache = cached.is_some();
    let bundle = cached.unwrap_or_default();
    let state: SharedState = Arc::new(Mutex::new(AppState::new(session.clone(), bundle, has_cache)));

    // Initial screen from local cache for instant startup
    ui.set_api_url(session.api_url.clone().into());
    ui.set_dark_mode(session.theme != "light");
    if session.token.is_some() {
        if has_cache && state.lock().unwrap().bundle.settings.setup_complete {
            ui.set_screen("main".into());
        } else if session.setup_complete {
            ui.set_screen("main".into());
        } else {
            ui.set_screen("setup".into());
        }
        state.lock().unwrap().sync_all_views(ui);
        spawn_refresh(ui.as_weak(), state.clone());
    } else {
        ui.set_screen("auth".into());
    }

    // 1-second live bell timer
    let timer = Box::leak(Box::new(Timer::default()));
    {
        let ui_w = ui.as_weak();
        let st = state.clone();
        timer.start(TimerMode::Repeated, Duration::from_secs(1), move || {
            if let Some(ui) = ui_w.upgrade() {
                if ui.get_screen().as_str() == "main" && ui.get_active_tab().as_str() == "today" {
                    st.lock().unwrap().sync_bell_only(&ui);
                }
            }
        });
    }

    // Theme toggle
    {
        let ui_w = ui.as_weak();
        let st = state.clone();
        ui.on_toggle_theme(move || {
            let Some(ui) = ui_w.upgrade() else { return };
            let next = if ui.get_dark_mode() { "light" } else { "dark" };
            ui.set_dark_mode(next == "dark");
            let api = {
                let mut s = st.lock().unwrap();
                s.session.theme = next.to_string();
                s.bundle.settings.theme = next.to_string();
                save_session(&s.session);
                s.sync_today_view(&ui);
                s.api.clone()
            };
            RT.spawn(async move {
                let _ = api.save_theme(next).await;
            });
        });
    }

    // Auth submit (login/register)
    {
        let ui_w = ui.as_weak();
        let st = state.clone();
        ui.on_auth_submit(move || {
            let Some(ui) = ui_w.upgrade() else { return };
            let api_url = ui.get_api_url().to_string();
            let email = ui.get_auth_email().trim().to_string();
            let pass = ui.get_auth_password().to_string();
            let uname = ui.get_auth_username().trim().to_string();
            let is_reg = ui.get_auth_register_mode();

            if api_url.trim().is_empty() || email.is_empty() || pass.is_empty() {
                ui.set_auth_error("Compila tutti i campi richiesti.".into());
                return;
            }
            if is_reg && uname.len() < 2 {
                ui.set_auth_error("Inserisci uno username valido (min 2 caratteri).".into());
                return;
            }

            ui.set_auth_error("".into());
            ui.set_busy(true);
            let mut api = {
                let mut s = st.lock().unwrap();
                s.session.api_url = api_url.trim().to_string();
                s.api.set_base_url(&api_url);
                save_session(&s.session);
                s.api.clone()
            };
            api.set_token(None);

            let ui_w2 = ui_w.clone();
            let st2 = st.clone();
            RT.spawn(async move {
                let res = if is_reg {
                    api.register(&uname, &email, &pass).await
                } else {
                    api.login(&email, &pass).await
                };
                let _ = slint::invoke_from_event_loop(move || {
                    let Some(ui) = ui_w2.upgrade() else { return };
                    ui.set_busy(false);
                    match res {
                        Ok(auth) => {
                            let mut s = st2.lock().unwrap();
                            s.session.token = Some(auth.token.clone());
                            s.session.username = Some(auth.username.clone());
                            s.session.setup_complete = auth.setup_complete;
                            s.api.set_token(Some(auth.token));
                            if let Some(bundle) = auth.timetable_data {
                                save_cached_bundle(&auth.username, &bundle);
                                s.bundle = bundle;
                                s.offline_cached = false;
                            }
                            save_session(&s.session);
                            ui.set_auth_password("".into());
                            ui.set_screen(if auth.setup_complete { "main" } else { "setup" }.into());
                            s.sync_all_views(&ui);
                            drop(s);
                            if auth.setup_complete {
                                spawn_refresh(ui.as_weak(), st2.clone());
                            }
                        }
                        Err(e) => ui.set_auth_error(e.into()),
                    }
                });
            });
        });
    }

    // Setup wizard save
    {
        let ui_w = ui.as_weak();
        let st = state.clone();
        ui.on_save_setup(move || {
            let Some(ui) = ui_w.upgrade() else { return };
            let mut days = Vec::new();
            if ui.get_setup_mon() { days.push("Lunedì".to_string()); }
            if ui.get_setup_tue() { days.push("Martedì".to_string()); }
            if ui.get_setup_wed() { days.push("Mercoledì".to_string()); }
            if ui.get_setup_thu() { days.push("Giovedì".to_string()); }
            if ui.get_setup_fri() { days.push("Venerdì".to_string()); }
            if ui.get_setup_sat() { days.push("Sabato".to_string()); }
            if days.is_empty() {
                show_toast(&ui, "Seleziona almeno un giorno scolastico.", true);
                return;
            }
            let hours = ui.get_setup_hours().clamp(3, 10);
            ui.set_busy(true);
            let api = st.lock().unwrap().api.clone();
            let ui_w2 = ui_w.clone();
            let st2 = st.clone();
            RT.spawn(async move {
                let res = api.save_settings(&days, hours).await;
                let _ = slint::invoke_from_event_loop(move || {
                    let Some(ui) = ui_w2.upgrade() else { return };
                    ui.set_busy(false);
                    match res {
                        Ok(()) => {
                            {
                                let mut s = st2.lock().unwrap();
                                s.bundle.settings.school_days = days.clone();
                                s.bundle.settings.hours_per_day = hours;
                                s.bundle.settings.setup_complete = true;
                                s.session.setup_complete = true;
                                s.selected_day = days[0].clone();
                                save_session(&s.session);
                                if let Some(u) = s.session.username.clone() {
                                    save_cached_bundle(&u, &s.bundle);
                                }
                                ui.set_screen("main".into());
                                s.sync_all_views(&ui);
                            }
                            spawn_refresh(ui.as_weak(), st2.clone());
                        }
                        Err(e) => show_toast(&ui, &e, true),
                    }
                });
            });
        });
    }

    // Navigation callbacks
    {
        let ui_w = ui.as_weak();
        ui.on_switch_tab(move |tab| {
            if let Some(ui) = ui_w.upgrade() {
                ui.set_active_tab(tab);
            }
        });
    }
    {
        let ui_w = ui.as_weak();
        let st = state.clone();
        ui.on_switch_today_mode(move |mode| {
            if let Some(ui) = ui_w.upgrade() {
                st.lock().unwrap().today_mode = mode.to_string();
                st.lock().unwrap().sync_today_view(&ui);
            }
        });
    }
    {
        let ui_w = ui.as_weak();
        let st = state.clone();
        ui.on_select_day(move |day| {
            if let Some(ui) = ui_w.upgrade() {
                st.lock().unwrap().selected_day = day.to_string();
                ui.set_selected_day(day);
                st.lock().unwrap().sync_timetable_view(&ui);
            }
        });
    }

    // Slot editor
    {
        let ui_w = ui.as_weak();
        let st = state.clone();
        ui.on_open_slot_editor(move |day, hour| {
            let Some(ui) = ui_w.upgrade() else { return };
            let s = st.lock().unwrap();
            ui.set_slot_day(day.clone());
            ui.set_slot_hour(hour);
            if let Some(slot) = s.bundle.slots.iter().find(|sl| sl.day == day.as_str() && sl.hour == hour) {
                ui.set_slot_subject(slot.subject.clone().into());
                ui.set_slot_room(slot.room.clone().into());
                ui.set_slot_color_hex(slot.color.clone().into());
                ui.set_slot_type(slot.slot_type.clone().into());
            } else {
                ui.set_slot_subject("".into());
                ui.set_slot_room("".into());
                ui.set_slot_color_hex("#DCE1FF".into());
                ui.set_slot_type("subject".into());
            }
            ui.set_active_modal("slot".into());
        });
    }
    {
        let ui_w = ui.as_weak();
        let st = state.clone();
        ui.on_save_slot(move || {
            let Some(ui) = ui_w.upgrade() else { return };
            let day = ui.get_slot_day().to_string();
            let hour = ui.get_slot_hour();
            let slot_type = ui.get_slot_type().to_string();
            let subject = if slot_type == "free" { String::new() } else { ui.get_slot_subject().trim().to_string() };
            let room = if slot_type == "free" { String::new() } else { ui.get_slot_room().trim().to_string() };
            let color = ui.get_slot_color_hex().to_string();
            if slot_type == "subject" && subject.is_empty() {
                show_toast(&ui, "Inserisci il nome della materia.", true);
                return;
            }
            let api = st.lock().unwrap().api.clone();
            let ui_w2 = ui_w.clone();
            let st2 = st.clone();
            ui.set_active_modal("".into());
            RT.spawn(async move {
                let res = api.save_slot(&day, hour, &subject, &color, &slot_type, &room).await;
                let _ = slint::invoke_from_event_loop(move || {
                    let Some(ui) = ui_w2.upgrade() else { return };
                    match res {
                        Ok(()) => {
                            show_toast(&ui, "Slot salvato.", false);
                            spawn_refresh(ui.as_weak(), st2);
                        }
                        Err(e) => show_toast(&ui, &e, true),
                    }
                });
            });
        });
    }
    {
        let ui_w = ui.as_weak();
        let st = state.clone();
        ui.on_delete_slot(move || {
            let Some(ui) = ui_w.upgrade() else { return };
            let day = ui.get_slot_day().to_string();
            let hour = ui.get_slot_hour();
            let api = st.lock().unwrap().api.clone();
            let ui_w2 = ui_w.clone();
            let st2 = st.clone();
            ui.set_active_modal("".into());
            RT.spawn(async move {
                let res = api.delete_slot(&day, hour).await;
                let _ = slint::invoke_from_event_loop(move || {
                    let Some(ui) = ui_w2.upgrade() else { return };
                    match res {
                        Ok(()) => {
                            show_toast(&ui, "Slot rimosso.", false);
                            spawn_refresh(ui.as_weak(), st2);
                        }
                        Err(e) => show_toast(&ui, &e, true),
                    }
                });
            });
        });
    }

    // Tasks callbacks
    {
        let ui_w = ui.as_weak();
        let st = state.clone();
        ui.on_set_task_filter(move |f| {
            if let Some(ui) = ui_w.upgrade() {
                st.lock().unwrap().task_filter = f.to_string();
                st.lock().unwrap().sync_tasks_view(&ui);
            }
        });
    }
    {
        let ui_w = ui.as_weak();
        ui.on_open_new_task(move |_day, hour, subj| {
            let Some(ui) = ui_w.upgrade() else { return };
            ui.set_task_edit_id(0);
            ui.set_task_form_kind("homework".into());
            ui.set_task_form_subject(subj);
            ui.set_task_form_date(to_iso(add_days(today_local(), 1)).into());
            ui.set_task_form_hour(hour.max(1));
            ui.set_task_form_content("".into());
            ui.set_task_form_recurrence("none".into());
            ui.set_active_modal("task".into());
        });
    }
    {
        let ui_w = ui.as_weak();
        let st = state.clone();
        ui.on_open_edit_task(move |id| {
            let Some(ui) = ui_w.upgrade() else { return };
            let s = st.lock().unwrap();
            if let Some(t) = s.bundle.notes.iter().find(|n| n.id == id as i64) {
                ui.set_task_edit_id(id);
                ui.set_task_form_kind(t.kind.clone().into());
                ui.set_task_form_subject(get_note_subject(t, &s.bundle.slots).into());
                ui.set_task_form_date(t.note_date.clone().unwrap_or_default().into());
                ui.set_task_form_hour(t.hour.max(1));
                ui.set_task_form_content(t.content.clone().into());
                ui.set_task_form_recurrence("none".into());
                ui.set_active_modal("task".into());
            }
        });
    }
    {
        let ui_w = ui.as_weak();
        let st = state.clone();
        ui.on_save_task(move || {
            let Some(ui) = ui_w.upgrade() else { return };
            let edit_id = ui.get_task_edit_id() as i64;
            let kind = ui.get_task_form_kind().to_string();
            let subject = ui.get_task_form_subject().trim().to_string();
            let date_str = ui.get_task_form_date().trim().to_string();
            let content = ui.get_task_form_content().trim().to_string();
            let recurrence = ui.get_task_form_recurrence().to_string();
            let fallback_hour = ui.get_task_form_hour().max(1);
            if content.is_empty() {
                show_toast(&ui, "Inserisci una descrizione.", true);
                return;
            }
            let (api, slots, hidden, school_days) = {
                let s = st.lock().unwrap();
                (
                    s.api.clone(),
                    s.bundle.slots.clone(),
                    s.bundle.settings.hidden_hours.clone(),
                    s.bundle.settings.school_days.clone(),
                )
            };
            ui.set_active_modal("".into());
            let ui_w2 = ui_w.clone();
            let st2 = st.clone();
            RT.spawn(async move {
                let subj_opt = if subject.is_empty() { None } else { Some(subject.as_str()) };
                let res: Result<(), String> = if edit_id > 0 {
                    let day = from_iso(&date_str)
                        .map(|d| day_name_it(d).to_string())
                        .unwrap_or_else(|| school_days.first().cloned().unwrap_or_else(|| "Lunedì".into()));
                    api.update_note(
                        edit_id,
                        &day,
                        fallback_hour,
                        &content,
                        if date_str.is_empty() { None } else { Some(date_str.as_str()) },
                        &kind,
                        subj_opt,
                    )
                    .await
                } else {
                    let dates = if date_str.is_empty() {
                        vec![String::new()]
                    } else {
                        generate_recurring_dates(&date_str, &recurrence, 4, &subject, &slots, &hidden, &school_days)
                    };
                    let mut last_err = None;
                    for d_iso in dates {
                        let day = from_iso(&d_iso)
                            .map(|d| day_name_it(d).to_string())
                            .unwrap_or_else(|| school_days.first().cloned().unwrap_or_else(|| "Lunedì".into()));
                        if let Err(e) = api
                            .create_note(
                                &day,
                                fallback_hour,
                                &content,
                                if d_iso.is_empty() { None } else { Some(d_iso.as_str()) },
                                &kind,
                                subj_opt,
                            )
                            .await
                        {
                            last_err = Some(e);
                            break;
                        }
                    }
                    match last_err {
                        Some(e) => Err(e),
                        None => Ok(()),
                    }
                };
                let _ = slint::invoke_from_event_loop(move || {
                    let Some(ui) = ui_w2.upgrade() else { return };
                    match res {
                        Ok(()) => {
                            show_toast(&ui, "Attività salvata.", false);
                            spawn_refresh(ui.as_weak(), st2);
                        }
                        Err(e) => show_toast(&ui, &e, true),
                    }
                });
            });
        });
    }
    {
        let ui_w = ui.as_weak();
        let st = state.clone();
        ui.on_toggle_task_done(move |id, done| {
            let Some(ui) = ui_w.upgrade() else { return };
            let api = {
                let mut s = st.lock().unwrap();
                if let Some(n) = s.bundle.notes.iter_mut().find(|x| x.id == id as i64) {
                    n.done = done;
                }
                s.sync_tasks_view(&ui);
                s.sync_today_view(&ui);
                s.api.clone()
            };
            let ui_w2 = ui_w.clone();
            let st2 = st.clone();
            RT.spawn(async move {
                let res = api.toggle_note_done(id as i64, done).await;
                let _ = slint::invoke_from_event_loop(move || {
                    let Some(ui) = ui_w2.upgrade() else { return };
                    if let Err(e) = res {
                        show_toast(&ui, &e, true);
                        spawn_refresh(ui.as_weak(), st2);
                    }
                });
            });
        });
    }
    {
        let ui_w = ui.as_weak();
        let st = state.clone();
        ui.on_postpone_task(move |id, mode| {
            let Some(ui) = ui_w.upgrade() else { return };
            let (api, target, content, kind) = {
                let s = st.lock().unwrap();
                let Some(t) = s.bundle.notes.iter().find(|n| n.id == id as i64) else { return };
                let Some(tgt) = compute_reschedule_target(
                    t,
                    mode.as_str(),
                    &today_iso(),
                    &s.bundle.slots,
                    &s.bundle.settings.hidden_hours,
                    &s.bundle.settings.school_days,
                ) else { return };
                (s.api.clone(), tgt, t.content.clone(), t.kind.clone())
            };
            let ui_w2 = ui_w.clone();
            let st2 = st.clone();
            RT.spawn(async move {
                let res = api
                    .update_note(
                        id as i64,
                        &target.day,
                        target.hour,
                        &content,
                        Some(&target.note_date),
                        &kind,
                        target.subject.as_deref(),
                    )
                    .await;
                let _ = slint::invoke_from_event_loop(move || {
                    let Some(ui) = ui_w2.upgrade() else { return };
                    match res {
                        Ok(()) => {
                            show_toast(&ui, &format!("Spostato al {}", target.note_date), false);
                            spawn_refresh(ui.as_weak(), st2);
                        }
                        Err(e) => show_toast(&ui, &e, true),
                    }
                });
            });
        });
    }
    {
        let ui_w = ui.as_weak();
        let st = state.clone();
        ui.on_delete_task(move |id| {
            let Some(ui) = ui_w.upgrade() else { return };
            let api = st.lock().unwrap().api.clone();
            let ui_w2 = ui_w.clone();
            let st2 = st.clone();
            RT.spawn(async move {
                let res = api.delete_note(id as i64).await;
                let _ = slint::invoke_from_event_loop(move || {
                    let Some(ui) = ui_w2.upgrade() else { return };
                    match res {
                        Ok(()) => {
                            show_toast(&ui, "Attività eliminata.", false);
                            spawn_refresh(ui.as_weak(), st2);
                        }
                        Err(e) => show_toast(&ui, &e, true),
                    }
                });
            });
        });
    }

    // Copy for LLM modal
    {
        let ui_w = ui.as_weak();
        let st = state.clone();
        ui.on_open_copy_modal(move || {
            let Some(ui) = ui_w.upgrade() else { return };
            {
                let mut s = st.lock().unwrap();
                s.copy_selected_ids = s
                    .bundle
                    .notes
                    .iter()
                    .filter(|n| is_task(n) && !n.done)
                    .map(|n| n.id)
                    .collect();
                s.sync_copy_modal(&ui);
            }
            ui.set_active_modal("copy".into());
        });
    }
    {
        let ui_w = ui.as_weak();
        let st = state.clone();
        ui.on_toggle_copy_task(move |id| {
            let Some(ui) = ui_w.upgrade() else { return };
            let mut s = st.lock().unwrap();
            let key = id as i64;
            if !s.copy_selected_ids.remove(&key) {
                s.copy_selected_ids.insert(key);
            }
            s.sync_copy_modal(&ui);
        });
    }
    {
        let ui_w = ui.as_weak();
        let st = state.clone();
        ui.on_copy_select_all(move |select_all| {
            let Some(ui) = ui_w.upgrade() else { return };
            let mut s = st.lock().unwrap();
            if select_all {
                s.copy_selected_ids = s
                    .bundle
                    .notes
                    .iter()
                    .filter(|n| is_task(n))
                    .map(|n| n.id)
                    .collect();
            } else {
                s.copy_selected_ids.clear();
            }
            s.sync_copy_modal(&ui);
        });
    }
    {
        let ui_w = ui.as_weak();
        let st = state.clone();
        ui.on_update_copy_options(move |group_by, inc_header, inc_att| {
            let Some(ui) = ui_w.upgrade() else { return };
            let mut s = st.lock().unwrap();
            s.copy_group_by = group_by.to_string();
            s.copy_include_header = inc_header;
            s.copy_include_attachments = inc_att;
            s.sync_copy_modal(&ui);
        });
    }
    {
        let ui_w = ui.as_weak();
        ui.on_copy_llm_to_clipboard(move || {
            let Some(ui) = ui_w.upgrade() else { return };
            let text = ui.get_copy_preview_text().to_string();
            if text.trim().is_empty() {
                show_toast(&ui, "Seleziona almeno un compito da copiare.", true);
                return;
            }
            match copy_to_clipboard(&text) {
                Ok(()) => show_toast(&ui, "Testo copiato negli appunti!", false),
                Err(e) => show_toast(&ui, &format!("Errore appunti: {}", e), true),
            }
        });
    }

    // Backpack callbacks
    {
        let ui_w = ui.as_weak();
        let st = state.clone();
        ui.on_switch_backpack_mode(move |m| {
            if let Some(ui) = ui_w.upgrade() {
                st.lock().unwrap().backpack_mode = m.to_string();
                ui.set_backpack_mode(m);
            }
        });
    }
    {
        let ui_w = ui.as_weak();
        let st = state.clone();
        ui.on_toggle_packed(move |mat_id, packed| {
            let Some(ui) = ui_w.upgrade() else { return };
            let target_iso = to_iso(add_days(today_local(), 1));
            let api = {
                let mut s = st.lock().unwrap();
                if let Some(p) = s
                    .bundle
                    .packed_items
                    .iter_mut()
                    .find(|x| x.material_id == mat_id as i64 && x.pack_date == target_iso)
                {
                    p.packed = packed;
                } else {
                    s.bundle.packed_items.push(crate::core::models::PackedItem {
                        material_id: mat_id as i64,
                        pack_date: target_iso.clone(),
                        packed,
                    });
                }
                s.sync_backpack_view(&ui);
                s.api.clone()
            };
            RT.spawn(async move {
                let _ = api.set_material_packed(mat_id as i64, &target_iso, packed).await;
            });
        });
    }
    {
        let ui_w = ui.as_weak();
        let st = state.clone();
        ui.on_toggle_today_packed(move |mat_id, packed| {
            let Some(ui) = ui_w.upgrade() else { return };
            let (target_iso, api) = {
                let mut s = st.lock().unwrap();
                let (date_iso, _, _) = s.active_today_target();
                if let Some(p) = s
                    .bundle
                    .packed_items
                    .iter_mut()
                    .find(|x| x.material_id == mat_id as i64 && x.pack_date == date_iso)
                {
                    p.packed = packed;
                } else {
                    s.bundle.packed_items.push(crate::core::models::PackedItem {
                        material_id: mat_id as i64,
                        pack_date: date_iso.clone(),
                        packed,
                    });
                }
                s.sync_today_view(&ui);
                s.sync_backpack_view(&ui);
                (date_iso, s.api.clone())
            };
            RT.spawn(async move {
                let _ = api.set_material_packed(mat_id as i64, &target_iso, packed).await;
            });
        });
    }
    {
        let ui_w = ui.as_weak();
        ui.on_open_material_modal(move || {
            let Some(ui) = ui_w.upgrade() else { return };
            ui.set_mat_form_subject("".into());
            ui.set_mat_form_item("".into());
            ui.set_mat_form_day("".into());
            ui.set_mat_form_hour("".into());
            ui.set_active_modal("material".into());
        });
    }
    {
        let ui_w = ui.as_weak();
        let st = state.clone();
        ui.on_save_material(move || {
            let Some(ui) = ui_w.upgrade() else { return };
            let subj = ui.get_mat_form_subject().trim().to_string();
            let item = ui.get_mat_form_item().trim().to_string();
            let day = ui.get_mat_form_day().trim().to_string();
            let hour: Option<i32> = ui.get_mat_form_hour().trim().parse().ok();
            if subj.is_empty() || item.is_empty() {
                show_toast(&ui, "Inserisci materia e materiale.", true);
                return;
            }
            let api = st.lock().unwrap().api.clone();
            let ui_w2 = ui_w.clone();
            let st2 = st.clone();
            ui.set_active_modal("".into());
            RT.spawn(async move {
                let day_opt = if day.is_empty() { None } else { Some(day.as_str()) };
                let res = api.create_material(&subj, &item, day_opt, hour).await;
                let _ = slint::invoke_from_event_loop(move || {
                    let Some(ui) = ui_w2.upgrade() else { return };
                    match res {
                        Ok(()) => {
                            show_toast(&ui, "Materiale aggiunto.", false);
                            spawn_refresh(ui.as_weak(), st2);
                        }
                        Err(e) => show_toast(&ui, &e, true),
                    }
                });
            });
        });
    }
    {
        let ui_w = ui.as_weak();
        let st = state.clone();
        ui.on_delete_material(move |id| {
            let Some(ui) = ui_w.upgrade() else { return };
            let api = st.lock().unwrap().api.clone();
            let ui_w2 = ui_w.clone();
            let st2 = st.clone();
            RT.spawn(async move {
                let res = api.delete_material(id as i64).await;
                let _ = slint::invoke_from_event_loop(move || {
                    let Some(ui) = ui_w2.upgrade() else { return };
                    match res {
                        Ok(()) => {
                            show_toast(&ui, "Materiale rimosso.", false);
                            spawn_refresh(ui.as_weak(), st2);
                        }
                        Err(e) => show_toast(&ui, &e, true),
                    }
                });
            });
        });
    }

    // Grades & Absences callbacks
    {
        let ui_w = ui.as_weak();
        let st = state.clone();
        ui.on_switch_grades_section(move |sec| {
            if let Some(ui) = ui_w.upgrade() {
                st.lock().unwrap().grades_section = sec.to_string();
                ui.set_grades_section(sec);
            }
        });
    }
    {
        let ui_w = ui.as_weak();
        let st = state.clone();
        ui.on_select_period(move |p| {
            if let Some(ui) = ui_w.upgrade() {
                st.lock().unwrap().selected_period = p;
                ui.set_selected_period(p);
                st.lock().unwrap().sync_grades_view(&ui);
            }
        });
    }
    {
        let ui_w = ui.as_weak();
        ui.on_open_grade_modal(move || {
            let Some(ui) = ui_w.upgrade() else { return };
            ui.set_grade_form_subject("".into());
            ui.set_grade_form_value("".into());
            ui.set_grade_form_weight("1".into());
            ui.set_grade_form_kind("scritto".into());
            ui.set_grade_form_date(today_iso().into());
            ui.set_grade_form_period(current_school_period());
            ui.set_grade_form_note("".into());
            ui.set_active_modal("grade".into());
        });
    }
    {
        let ui_w = ui.as_weak();
        let st = state.clone();
        ui.on_open_grade_from_test(move |task_id| {
            let Some(ui) = ui_w.upgrade() else { return };
            let s = st.lock().unwrap();
            if let Some(t) = s.bundle.notes.iter().find(|n| n.id == task_id as i64) {
                ui.set_grade_form_subject(get_note_subject(t, &s.bundle.slots).into());
                ui.set_grade_form_value("".into());
                ui.set_grade_form_weight("1".into());
                ui.set_grade_form_kind(infer_grade_kind_from_test(t).into());
                ui.set_grade_form_date(t.note_date.clone().unwrap_or_else(today_iso).into());
                ui.set_grade_form_period(current_school_period());
                ui.set_grade_form_note(t.content.clone().into());
                ui.set_active_modal("grade".into());
            }
        });
    }
    {
        let ui_w = ui.as_weak();
        let st = state.clone();
        ui.on_save_grade(move || {
            let Some(ui) = ui_w.upgrade() else { return };
            let subj = ui.get_grade_form_subject().trim().to_string();
            let val_opt = normalize_grade_value(ui.get_grade_form_value().as_str());
            let weight: f64 = ui
                .get_grade_form_weight()
                .replace(',', ".")
                .parse()
                .ok()
                .filter(|w: &f64| *w > 0.0 && *w <= 10.0)
                .unwrap_or(1.0);
            let kind = ui.get_grade_form_kind().to_string();
            let date = ui.get_grade_form_date().trim().to_string();
            let period = if ui.get_grade_form_period() == 2 { 2 } else { 1 };
            let note = ui.get_grade_form_note().trim().to_string();
            let Some(val) = val_opt else {
                show_toast(&ui, "Voto non valido (es. 7, 7+, 6½, 8-).", true);
                return;
            };
            if subj.is_empty() {
                show_toast(&ui, "Inserisci la materia.", true);
                return;
            }
            let api = st.lock().unwrap().api.clone();
            let ui_w2 = ui_w.clone();
            let st2 = st.clone();
            ui.set_active_modal("".into());
            RT.spawn(async move {
                let d = if date.is_empty() { today_iso() } else { date };
                let res = api.create_grade(&subj, val, weight, &kind, &d, period, &note).await;
                let _ = slint::invoke_from_event_loop(move || {
                    let Some(ui) = ui_w2.upgrade() else { return };
                    match res {
                        Ok(()) => {
                            show_toast(&ui, "Voto salvato.", false);
                            spawn_refresh(ui.as_weak(), st2);
                        }
                        Err(e) => show_toast(&ui, &e, true),
                    }
                });
            });
        });
    }
    {
        let ui_w = ui.as_weak();
        let st = state.clone();
        ui.on_delete_grade(move |id| {
            let Some(ui) = ui_w.upgrade() else { return };
            let api = st.lock().unwrap().api.clone();
            let ui_w2 = ui_w.clone();
            let st2 = st.clone();
            RT.spawn(async move {
                let res = api.delete_grade(id as i64).await;
                let _ = slint::invoke_from_event_loop(move || {
                    let Some(ui) = ui_w2.upgrade() else { return };
                    match res {
                        Ok(()) => {
                            show_toast(&ui, "Voto eliminato.", false);
                            spawn_refresh(ui.as_weak(), st2);
                        }
                        Err(e) => show_toast(&ui, &e, true),
                    }
                });
            });
        });
    }
    {
        let ui_w = ui.as_weak();
        ui.on_open_absence_modal(move || {
            let Some(ui) = ui_w.upgrade() else { return };
            ui.set_absence_form_kind("absence".into());
            ui.set_absence_form_date(today_iso().into());
            ui.set_absence_form_hours("1".into());
            ui.set_absence_form_subject("".into());
            ui.set_absence_form_justified(false);
            ui.set_absence_form_note("".into());
            ui.set_active_modal("absence".into());
        });
    }
    {
        let ui_w = ui.as_weak();
        let st = state.clone();
        ui.on_save_absence(move || {
            let Some(ui) = ui_w.upgrade() else { return };
            let kind = ui.get_absence_form_kind().to_string();
            let date = ui.get_absence_form_date().trim().to_string();
            let hours: i32 = ui.get_absence_form_hours().trim().parse().unwrap_or(1).clamp(1, 12);
            let subj = ui.get_absence_form_subject().trim().to_string();
            let justified = ui.get_absence_form_justified();
            let note = ui.get_absence_form_note().trim().to_string();
            let api = st.lock().unwrap().api.clone();
            let ui_w2 = ui_w.clone();
            let st2 = st.clone();
            ui.set_active_modal("".into());
            RT.spawn(async move {
                let d = if date.is_empty() { today_iso() } else { date };
                let res = api.create_absence(&kind, &d, hours, &subj, justified, &note).await;
                let _ = slint::invoke_from_event_loop(move || {
                    let Some(ui) = ui_w2.upgrade() else { return };
                    match res {
                        Ok(()) => {
                            show_toast(&ui, "Assenza registrata.", false);
                            spawn_refresh(ui.as_weak(), st2);
                        }
                        Err(e) => show_toast(&ui, &e, true),
                    }
                });
            });
        });
    }
    {
        let ui_w = ui.as_weak();
        let st = state.clone();
        ui.on_toggle_absence_justified(move |id, justified| {
            let Some(ui) = ui_w.upgrade() else { return };
            let (api, item) = {
                let mut s = st.lock().unwrap();
                let found = s.bundle.absences.iter_mut().find(|a| a.id == id as i64).map(|a| {
                    a.justified = justified;
                    a.clone()
                });
                s.sync_grades_view(&ui);
                (s.api.clone(), found)
            };
            if let Some(a) = item {
                RT.spawn(async move {
                    let _ = api
                        .update_absence(a.id, &a.kind, &a.absence_date, a.hours, &a.subject, justified, &a.note)
                        .await;
                });
            }
        });
    }
    {
        let ui_w = ui.as_weak();
        let st = state.clone();
        ui.on_delete_absence(move |id| {
            let Some(ui) = ui_w.upgrade() else { return };
            let api = st.lock().unwrap().api.clone();
            let ui_w2 = ui_w.clone();
            let st2 = st.clone();
            RT.spawn(async move {
                let res = api.delete_absence(id as i64).await;
                let _ = slint::invoke_from_event_loop(move || {
                    let Some(ui) = ui_w2.upgrade() else { return };
                    match res {
                        Ok(()) => {
                            show_toast(&ui, "Voce eliminata.", false);
                            spawn_refresh(ui.as_weak(), st2);
                        }
                        Err(e) => show_toast(&ui, &e, true),
                    }
                });
            });
        });
    }

    // AI Assistant
    {
        let ui_w = ui.as_weak();
        let st = state.clone();
        ui.on_open_ai_modal(move || {
            let Some(ui) = ui_w.upgrade() else { return };
            st.lock().unwrap().sync_ai_view(&ui);
            ui.set_active_modal("ai".into());
        });
    }
    {
        let ui_w = ui.as_weak();
        let st = state.clone();
        ui.on_send_ai_message(move || {
            let Some(ui) = ui_w.upgrade() else { return };
            let msg = ui.get_ai_input().trim().to_string();
            if msg.is_empty() {
                return;
            }
            ui.set_ai_input("".into());
            ui.set_ai_loading(true);
            let (api, history) = {
                let mut s = st.lock().unwrap();
                let prev = s.ai_history.clone();
                s.ai_history.push(AiMessage { role: "user".into(), text: msg.clone() });
                s.ai_actions.push(String::new());
                s.sync_ai_view(&ui);
                (s.api.clone(), prev)
            };
            let ui_w2 = ui_w.clone();
            let st2 = st.clone();
            RT.spawn(async move {
                let res = api.ai_chat(&msg, &history).await;
                let _ = slint::invoke_from_event_loop(move || {
                    let Some(ui) = ui_w2.upgrade() else { return };
                    ui.set_ai_loading(false);
                    let mut s = st2.lock().unwrap();
                    match res {
                        Ok(resp) => {
                            s.ai_history.push(AiMessage { role: "assistant".into(), text: resp.reply });
                            s.ai_actions.push(resp.actions.join(" · "));
                            if let Some(bundle) = resp.timetable_data {
                                s.bundle = bundle;
                                if let Some(u) = s.session.username.clone() {
                                    save_cached_bundle(&u, &s.bundle);
                                }
                                s.sync_all_views(&ui);
                            }
                            if resp.undo_snapshot.is_some() {
                                s.ai_undo_snapshot = resp.undo_snapshot;
                            }
                            s.sync_ai_view(&ui);
                        }
                        Err(e) => {
                            s.ai_history.push(AiMessage { role: "assistant".into(), text: format!("Errore: {}", e) });
                            s.ai_actions.push(String::new());
                            s.sync_ai_view(&ui);
                        }
                    }
                });
            });
        });
    }
    {
        let ui_w = ui.as_weak();
        let st = state.clone();
        ui.on_undo_ai_change(move || {
            let Some(ui) = ui_w.upgrade() else { return };
            let (api, snap_opt) = {
                let s = st.lock().unwrap();
                (s.api.clone(), s.ai_undo_snapshot.clone())
            };
            let Some(snap) = snap_opt else { return };
            ui.set_ai_loading(true);
            let ui_w2 = ui_w.clone();
            let st2 = st.clone();
            RT.spawn(async move {
                let res = api.ai_undo(snap).await;
                let _ = slint::invoke_from_event_loop(move || {
                    let Some(ui) = ui_w2.upgrade() else { return };
                    ui.set_ai_loading(false);
                    match res {
                        Ok(bundle) => {
                            let mut s = st2.lock().unwrap();
                            s.bundle = bundle;
                            s.ai_undo_snapshot = None;
                            if let Some(u) = s.session.username.clone() {
                                save_cached_bundle(&u, &s.bundle);
                            }
                            s.sync_all_views(&ui);
                            show_toast(&ui, "Ultima modifica AI annullata.", false);
                        }
                        Err(e) => show_toast(&ui, &e, true),
                    }
                });
            });
        });
    }

    // Settings, refresh, logout, modal close, toast dismiss
    {
        let ui_w = ui.as_weak();
        ui.on_open_settings_modal(move || {
            if let Some(ui) = ui_w.upgrade() {
                ui.set_active_modal("settings".into());
            }
        });
    }
    {
        let ui_w = ui.as_weak();
        let st = state.clone();
        ui.on_save_api_url(move || {
            let Some(ui) = ui_w.upgrade() else { return };
            let url = ui.get_api_url().trim().to_string();
            if url.is_empty() {
                show_toast(&ui, "Inserisci un URL valido.", true);
                return;
            }
            {
                let mut s = st.lock().unwrap();
                s.session.api_url = url.clone();
                s.api.set_base_url(&url);
                save_session(&s.session);
            }
            ui.set_active_modal("".into());
            spawn_refresh(ui.as_weak(), st.clone());
        });
    }
    {
        let ui_w = ui.as_weak();
        let st = state.clone();
        ui.on_refresh_all(move || {
            spawn_refresh(ui_w.clone(), st.clone());
        });
    }
    {
        let ui_w = ui.as_weak();
        let st = state.clone();
        ui.on_logout(move || {
            let Some(ui) = ui_w.upgrade() else { return };
            let mut s = st.lock().unwrap();
            if let Some(u) = s.session.username.clone() {
                clear_cached_bundle(&u);
            }
            s.session.token = None;
            s.session.username = None;
            s.session.setup_complete = false;
            s.api.set_token(None);
            s.bundle = TimetableBundle::default();
            s.ai_history.clear();
            s.ai_actions.clear();
            s.ai_undo_snapshot = None;
            save_session(&s.session);
            ui.set_active_modal("".into());
            ui.set_screen("auth".into());
            show_toast(&ui, "Disconnesso.", false);
        });
    }
    {
        let ui_w = ui.as_weak();
        ui.on_close_modal(move || {
            if let Some(ui) = ui_w.upgrade() {
                ui.set_active_modal("".into());
            }
        });
    }
    {
        let ui_w = ui.as_weak();
        ui.on_dismiss_toast(move || {
            if let Some(ui) = ui_w.upgrade() {
                ui.set_toast_text("".into());
            }
        });
    }
}
