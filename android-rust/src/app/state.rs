use crate::core::api::ApiClient;
use crate::core::bell::{format_countdown, get_bell_entry_for_hour, get_live_bell_status_at, LiveBellStatus};
use crate::core::dates::{
    add_days, auto_day_view, day_name_it, format_day_long_month_it, format_day_month,
    format_long_date_it, format_readable_it, to_iso, today_iso, today_local, tomorrow_iso,
};
use crate::core::grades::{
    compute_weighted_average, current_school_period, format_average, format_grade_display,
    summarize_absences, summarize_grades_by_subject,
};
use crate::core::materials::{build_backpack_diff, build_packing_list, get_materials_for_slot};
use crate::core::models::{
    is_light_color, parse_hex_color, AiMessage, SessionConfig, TimetableBundle,
};
use crate::core::task_export::format_tasks_for_llm;
use crate::core::tasks::{get_note_subject, is_task, sort_tasks_by_urgency, summarize_tasks};
use crate::{
    AbsenceRow, AiChatBubble, AppWindow, CopyTaskRow, DiffRow, GradeEntryRow, LessonMaterialChip,
    LessonMaterialRow, LessonNoteChip, MaterialRow, PackingRow, SubjectGradeRow, TaskRow,
    TimetableSlotRow, TodayLessonRow,
};
use chrono::{Local, Timelike};
use slint::{Color, ModelRc, SharedString, VecModel};
use std::collections::HashSet;
use std::sync::{Arc, Mutex};

pub type SharedState = Arc<Mutex<AppState>>;

fn slint_color(hex: &str) -> Color {
    let (r, g, b) = parse_hex_color(hex);
    Color::from_rgb_u8(r, g, b)
}

fn fg_for(hex: &str) -> Color {
    if is_light_color(hex) {
        Color::from_rgb_u8(0x1C, 0x1B, 0x1F)
    } else {
        Color::from_rgb_u8(0xF4, 0xEF, 0xF4)
    }
}

fn mix_color(fg_hex: &str, bg_hex: &str, weight: f32) -> Color {
    let (fr, fg, fb) = parse_hex_color(fg_hex);
    let (br, bg, bb) = parse_hex_color(bg_hex);
    let w = weight.clamp(0.0, 1.0);
    let r = (fr as f32 * w + br as f32 * (1.0 - w)).round() as u8;
    let g = (fg as f32 * w + bg as f32 * (1.0 - w)).round() as u8;
    let b = (fb as f32 * w + bb as f32 * (1.0 - w)).round() as u8;
    Color::from_rgb_u8(r, g, b)
}

fn wrap_material_chips(chips: Vec<LessonMaterialChip>, max_row_px: f32) -> Vec<LessonMaterialRow> {
    if chips.is_empty() {
        return Vec::new();
    }
    let mut rows = Vec::new();
    let mut current: Vec<LessonMaterialChip> = Vec::new();
    let mut used = 0.0f32;
    let gap = 6.0f32;

    for chip in chips {
        let est_w = (44.0 + chip.item.chars().count() as f32 * 6.8).min(max_row_px);
        let needed = if current.is_empty() { est_w } else { gap + est_w };
        if !current.is_empty() && used + needed > max_row_px {
            rows.push(LessonMaterialRow {
                chips: ModelRc::new(VecModel::from(std::mem::take(&mut current))),
            });
            used = est_w;
        } else {
            used += needed;
        }
        current.push(chip);
    }

    if !current.is_empty() {
        rows.push(LessonMaterialRow {
            chips: ModelRc::new(VecModel::from(current)),
        });
    }
    rows
}

pub struct AppState {
    pub session: SessionConfig,
    pub bundle: TimetableBundle,
    pub api: ApiClient,
    pub today_mode: String,
    pub selected_day: String,
    pub task_filter: String,
    pub backpack_mode: String,
    pub grades_section: String,
    pub selected_period: i32,
    pub copy_selected_ids: HashSet<i64>,
    pub copy_group_by: String,
    pub copy_include_header: bool,
    pub copy_include_attachments: bool,
    pub ai_history: Vec<AiMessage>,
    pub ai_actions: Vec<String>,
    pub ai_undo_snapshot: Option<serde_json::Value>,
    pub offline_cached: bool,
}

impl AppState {
    pub fn new(session: SessionConfig, bundle: TimetableBundle, offline_cached: bool) -> Self {
        let api = ApiClient::new(&session.api_url, session.token.clone());
        let selected_day = bundle
            .settings
            .school_days
            .first()
            .cloned()
            .unwrap_or_else(|| "Lunedì".to_string());

        Self {
            session,
            bundle,
            api,
            today_mode: auto_day_view().to_string(),
            selected_day,
            task_filter: "todo".to_string(),
            backpack_mode: "list".to_string(),
            grades_section: "grades".to_string(),
            selected_period: current_school_period(),
            copy_selected_ids: HashSet::new(),
            copy_group_by: "date".to_string(),
            copy_include_header: true,
            copy_include_attachments: true,
            ai_history: Vec::new(),
            ai_actions: Vec::new(),
            ai_undo_snapshot: None,
            offline_cached,
        }
    }

    pub fn active_today_target(&self) -> (String, String, bool) {
        let base = today_local();
        let is_today = self.today_mode == "today";
        let dt = if is_today { base } else { add_days(base, 1) };
        (to_iso(dt), day_name_it(dt).to_string(), is_today)
    }

    pub fn sync_all_views(&self, ui: &AppWindow) {
        let uname = self.session.username.clone().unwrap_or_default();
        ui.set_username(uname.clone().into());
        let initial = uname
            .trim()
            .chars()
            .next()
            .map(|c| c.to_uppercase().to_string())
            .unwrap_or_else(|| "?".to_string());
        ui.set_user_initial(initial.into());
        let av_hex = if self.bundle.settings.avatar_color.trim().is_empty() {
            "#6200A9"
        } else {
            self.bundle.settings.avatar_color.trim()
        };
        ui.set_avatar_color(slint_color(av_hex));
        ui.set_api_url(self.session.api_url.clone().into());
        ui.set_dark_mode(self.session.theme != "light");
        ui.set_offline_cached(self.offline_cached);
        ui.set_selected_period(self.selected_period);
        ui.set_selected_day(self.selected_day.clone().into());
        ui.set_today_day_mode(self.today_mode.clone().into());
        ui.set_task_filter(self.task_filter.clone().into());
        ui.set_backpack_mode(self.backpack_mode.clone().into());
        ui.set_grades_section(self.grades_section.clone().into());

        let days_model: Vec<SharedString> = self
            .bundle
            .settings
            .school_days
            .iter()
            .map(|d| d.clone().into())
            .collect();
        ui.set_school_days_list(ModelRc::new(VecModel::from(days_model)));

        self.sync_today_view(ui);
        self.sync_timetable_view(ui);
        self.sync_tasks_view(ui);
        self.sync_backpack_view(ui);
        self.sync_grades_view(ui);
        self.sync_ai_view(ui);
    }

    pub fn sync_bell_only(&self, ui: &AppWindow) {
        let (date_iso, day_name, is_today) = self.active_today_target();
        if !is_today {
            ui.set_show_bell_card(false);
            return;
        }
        let is_school = self
            .bundle
            .settings
            .school_days
            .iter()
            .any(|d| d == &day_name);
        let is_vac = self.bundle.vacations.iter().any(|v| {
            date_iso.as_str() >= v.start_date.as_str() && date_iso.as_str() <= v.end_date.as_str()
        });
        let hours: Vec<i32> = (1..=self.bundle.settings.hours_per_day.clamp(1, 10))
            .filter(|h| !self.bundle.settings.hidden_hours.contains(h))
            .collect();
        let now = Local::now();
        let now_sec = (now.hour() * 3600 + now.minute() * 60 + now.second()) as i32;

        match get_live_bell_status_at(
            &self.bundle.settings.bell_schedule,
            &day_name,
            &hours,
            &date_iso,
            &self.bundle.substitutions,
            now_sec,
            is_school,
            is_vac,
        ) {
            Some(LiveBellStatus::BeforeSchool {
                next_hour,
                next_bell_time,
                remaining_sec,
            }) => {
                ui.set_show_bell_card(true);
                ui.set_bell_kind("idle".into());
                ui.set_bell_badge("PRIMA DELL'INIZIO".into());
                ui.set_bell_title(
                    format!("{}ª ora inizia alle {}", next_hour, next_bell_time).into(),
                );
                ui.set_bell_countdown(format_countdown(remaining_sec).into());
                ui.set_bell_progress(0.0);
            }
            Some(LiveBellStatus::InLesson {
                current_hour,
                start,
                end,
                remaining_sec,
                progress,
            }) => {
                let subj = self
                    .bundle
                    .slots
                    .iter()
                    .find(|s| s.day == day_name && s.hour == current_hour && s.slot_type != "free")
                    .map(|s| s.subject.as_str())
                    .unwrap_or("Lezione in corso");
                ui.set_show_bell_card(true);
                ui.set_bell_kind("lesson".into());
                ui.set_bell_badge(format!("{}ª ORA IN CORSO", current_hour).into());
                ui.set_bell_title(format!("{} ({} – {})", subj, start, end).into());
                ui.set_bell_countdown(format_countdown(remaining_sec).into());
                ui.set_bell_progress(progress);
            }
            Some(LiveBellStatus::InBreak {
                next_hour,
                start,
                end,
                remaining_sec,
                is_long_break,
                progress,
            }) => {
                ui.set_show_bell_card(true);
                ui.set_bell_kind("break".into());
                ui.set_bell_badge(
                    (if is_long_break {
                        "INTERVALLO"
                    } else {
                        "CAMBIO ORA"
                    })
                    .into(),
                );
                ui.set_bell_title(
                    format!("Poi {}ª ora ({} – {})", next_hour, start, end).into(),
                );
                ui.set_bell_countdown(format_countdown(remaining_sec).into());
                ui.set_bell_progress(progress);
            }
            Some(LiveBellStatus::AfterSchool { last_bell_time }) => {
                ui.set_show_bell_card(true);
                ui.set_bell_kind("idle".into());
                ui.set_bell_badge("FINE LEZIONI".into());
                ui.set_bell_title(format!("Ultima campanella alle {}", last_bell_time).into());
                ui.set_bell_countdown("Fine".into());
                ui.set_bell_progress(1.0);
            }
            Some(LiveBellStatus::NoLessons) => {
                ui.set_show_bell_card(true);
                ui.set_bell_kind("idle".into());
                ui.set_bell_badge("NESSUNA LEZIONE".into());
                ui.set_bell_title("Tutte le ore odierne risultano sospese.".into());
                ui.set_bell_countdown("—".into());
                ui.set_bell_progress(0.0);
            }
            None => ui.set_show_bell_card(false),
        }
    }

    pub fn sync_today_view(&self, ui: &AppWindow) {
        let (date_iso, day_name, is_today) = self.active_today_target();
        let eyebrow = format!(
            "{} · {}",
            if is_today { "OGGI" } else { "DOMANI" },
            format_long_date_it(&date_iso).to_uppercase()
        );
        ui.set_today_eyebrow(eyebrow.into());
        ui.set_today_day_name(day_name.clone().into());
        let heading = format!(
            "{} — {}",
            if is_today { "Oggi" } else { "Domani" },
            format_readable_it(&date_iso)
        );
        ui.set_today_heading(heading.into());

        let vac = self.bundle.vacations.iter().find(|v| {
            date_iso.as_str() >= v.start_date.as_str() && date_iso.as_str() <= v.end_date.as_str()
        });
        let is_school = self
            .bundle
            .settings
            .school_days
            .iter()
            .any(|d| d == &day_name);
        ui.set_today_is_school_day(is_school);

        if let Some(v) = vac {
            let vac_hex = if v.color.trim().is_empty() {
                "#EFB8C8"
            } else {
                v.color.trim()
            };
            let base_hex = if self.session.theme != "light" {
                "#100C15"
            } else {
                "#FFFFFF"
            };
            ui.set_today_has_vacation(true);
            ui.set_today_vacation_name(v.name.clone().into());
            ui.set_today_vacation_until(
                format!("fino al {}", format_day_long_month_it(&v.end_date)).into(),
            );
            ui.set_today_vacation_color(slint_color(vac_hex));
            ui.set_today_vacation_bg(mix_color(vac_hex, base_hex, 0.14));
        } else {
            ui.set_today_has_vacation(false);
            ui.set_today_vacation_name("".into());
            ui.set_today_vacation_until("".into());
        }

        let subheading = if let Some(v) = vac {
            format!("Vacanza: {}", v.name)
        } else if !is_school {
            "Giorno non scolastico".to_string()
        } else {
            day_name.clone()
        };
        ui.set_today_subheading(subheading.into());
        self.sync_bell_only(ui);

        let current_hour = if is_today {
            let hours: Vec<i32> = (1..=self.bundle.settings.hours_per_day.clamp(1, 10)).collect();
            let now = Local::now();
            let now_sec = (now.hour() * 3600 + now.minute() * 60 + now.second()) as i32;
            match get_live_bell_status_at(
                &self.bundle.settings.bell_schedule,
                &day_name,
                &hours,
                &date_iso,
                &self.bundle.substitutions,
                now_sec,
                is_school,
                vac.is_some(),
            ) {
                Some(LiveBellStatus::InLesson { current_hour, .. }) => Some(current_hour),
                _ => None,
            }
        } else {
            None
        };

        let mut lessons = Vec::new();
        // Match DayView.jsx: keep showing lessons even during vacation (only hide on non-school days)
        if is_school {
            let max_h = self.bundle.settings.hours_per_day.clamp(1, 10);
            for h in 1..=max_h {
                if self.bundle.settings.hidden_hours.contains(&h) {
                    continue;
                }
                let Some(slot) = self
                    .bundle
                    .slots
                    .iter()
                    .find(|s| s.day == day_name && s.hour == h)
                else {
                    continue;
                };
                let bell = get_bell_entry_for_hour(
                    &self.bundle.settings.bell_schedule,
                    h,
                    Some(&day_name),
                );
                let sub = self.bundle.substitutions.iter().find(|s| {
                    s.day == day_name
                        && s.sub_date == date_iso
                        && s.hour > 0
                        && s.hour <= h
                        && s.hour_to.unwrap_or(s.hour) >= h
                });
                let sub_note = sub
                    .map(|s| {
                        if s.note.trim().is_empty() {
                            format!("Supplenza: {}", s.substitute)
                        } else {
                            format!("{} · {}", s.substitute, s.note)
                        }
                    })
                    .unwrap_or_default();

                let is_free = slot.slot_type == "free";
                let mat_chips: Vec<LessonMaterialChip> = if !is_free && sub.is_none() && !slot.subject.trim().is_empty() {
                    get_materials_for_slot(&slot.subject, &day_name, h, &self.bundle.materials)
                        .into_iter()
                        .map(|m| {
                            let packed = self
                                .bundle
                                .packed_items
                                .iter()
                                .any(|p| p.material_id == m.id && p.pack_date == date_iso && p.packed);
                            LessonMaterialChip {
                                material_id: m.id as i32,
                                item: m.item.clone().into(),
                                packed,
                            }
                        })
                        .collect()
                } else {
                    Vec::new()
                };
                let has_mats = !mat_chips.is_empty();
                let material_rows = wrap_material_chips(mat_chips, 286.0);

                let mut hour_notes: Vec<&crate::core::models::NoteItem> = self
                    .bundle
                    .notes
                    .iter()
                    .filter(|n| {
                        n.day == day_name
                            && n.hour == h
                            && n.note_date
                                .as_deref()
                                .map(|d| d.is_empty() || d == date_iso.as_str())
                                .unwrap_or(true)
                    })
                    .collect();
                hour_notes.sort_by_key(|n| (!is_task(n), n.done));
                let note_chips: Vec<LessonNoteChip> = hour_notes
                    .iter()
                    .map(|n| LessonNoteChip {
                        id: n.id as i32,
                        kind: n.kind.clone().into(),
                        content: n.content.clone().into(),
                        done: n.done,
                        is_task: is_task(n),
                    })
                    .collect();

                let count = hour_notes.iter().filter(|n| is_task(n) && !n.done).count();
                let has_expand = has_mats || !note_chips.is_empty() || sub.is_some();

                let base_h = 70;
                let sub_h = if !sub_note.is_empty() { 18 } else { 0 };
                let mats_h = if material_rows.is_empty() {
                    0
                } else {
                    6 + (material_rows.len() as i32 * 34)
                };
                let notes_h = if note_chips.is_empty() {
                    0
                } else {
                    let body: i32 = note_chips
                        .iter()
                        .map(|n| {
                            let lines = ((n.content.chars().count() as f32 / 34.0).ceil() as i32).max(1);
                            18 + lines * 16
                        })
                        .sum();
                    8 + body + (note_chips.len() as i32 - 1) * 5
                };
                let min_height_px = base_h + sub_h + mats_h + notes_h;

                lessons.push(TodayLessonRow {
                    hour: h,
                    start_time: bell.start.clone().into(),
                    end_time: bell.end.clone().into(),
                    time_range: format!("{} - {}", bell.start, bell.end).into(),
                    subject: (if is_free {
                        "Ora libera"
                    } else {
                        slot.subject.as_str()
                    })
                    .into(),
                    room: slot.room.clone().into(),
                    bg_color: slint_color(&slot.color),
                    fg_color: fg_for(&slot.color),
                    is_free,
                    is_current: current_hour == Some(h),
                    has_expand,
                    substitute_note: sub_note.into(),
                    tasks_badge: if count > 0 {
                        format!("{}", count).into()
                    } else {
                        "".into()
                    },
                    min_height_px,
                    material_rows: ModelRc::new(VecModel::from(material_rows)),
                    notes: ModelRc::new(VecModel::from(note_chips)),
                });
            }
        }
        ui.set_today_lessons(ModelRc::new(VecModel::from(lessons)));

        let t_iso = today_iso();
        let day_tasks: Vec<TaskRow> = self
            .bundle
            .notes
            .iter()
            .filter(|n| is_task(n) && n.note_date.as_deref() == Some(date_iso.as_str()))
            .map(|n| self.to_task_row(n, &t_iso))
            .collect();
        ui.set_today_tasks(ModelRc::new(VecModel::from(day_tasks)));
    }

    pub fn sync_timetable_view(&self, ui: &AppWindow) {
        let max_h = self.bundle.settings.hours_per_day.clamp(1, 10);
        let mut rows = Vec::new();
        for h in 1..=max_h {
            if self.bundle.settings.hidden_hours.contains(&h) {
                continue;
            }
            let bell = get_bell_entry_for_hour(
                &self.bundle.settings.bell_schedule,
                h,
                Some(&self.selected_day),
            );
            let slot = self
                .bundle
                .slots
                .iter()
                .find(|s| s.day == self.selected_day && s.hour == h);

            if let Some(s) = slot {
                let is_free = s.slot_type == "free";
                rows.push(TimetableSlotRow {
                    hour: h,
                    time_range: format!("{}-{}", bell.start, bell.end).into(),
                    subject: (if is_free {
                        "Ora libera"
                    } else {
                        s.subject.as_str()
                    })
                    .into(),
                    room: s.room.clone().into(),
                    slot_type: s.slot_type.clone().into(),
                    bg_color: slint_color(&s.color),
                    fg_color: fg_for(&s.color),
                    color_hex: s.color.clone().into(),
                    is_empty: false,
                });
            } else {
                rows.push(TimetableSlotRow {
                    hour: h,
                    time_range: format!("{}-{}", bell.start, bell.end).into(),
                    subject: "".into(),
                    room: "".into(),
                    slot_type: "subject".into(),
                    bg_color: slint_color("#DCE1FF"),
                    fg_color: fg_for("#DCE1FF"),
                    color_hex: "#DCE1FF".into(),
                    is_empty: true,
                });
            }
        }
        ui.set_timetable_slots(ModelRc::new(VecModel::from(rows)));
    }

    fn to_task_row(&self, n: &crate::core::models::NoteItem, t_iso: &str) -> TaskRow {
        let subj = get_note_subject(n, &self.bundle.slots);
        let date_str = n.note_date.clone().unwrap_or_default();
        let date_label = if date_str.is_empty() {
            "Senza data".to_string()
        } else {
            format_readable_it(&date_str)
        };
        let att_names: Vec<&str> = self
            .bundle
            .attachments
            .iter()
            .filter(|a| a.note_id == n.id)
            .map(|a| a.filename.as_str())
            .collect();
        let is_overdue = !n.done && !date_str.is_empty() && date_str.as_str() < t_iso;
        let subject_color_hex = self
            .bundle
            .slots
            .iter()
            .find(|s| {
                if !subj.is_empty() && !s.subject.is_empty() {
                    s.subject.eq_ignore_ascii_case(&subj)
                } else {
                    s.day == n.day && s.hour == n.hour
                }
            })
            .map(|s| s.color.as_str())
            .filter(|c| !c.trim().is_empty())
            .unwrap_or("#DCE1FF");

        TaskRow {
            id: n.id as i32,
            day: n.day.clone().into(),
            hour: n.hour,
            subject: subj.into(),
            subject_color: slint_color(subject_color_hex),
            content: n.content.clone().into(),
            note_date: date_str.into(),
            date_label: date_label.into(),
            kind: n.kind.clone().into(),
            done: n.done,
            attachments_label: att_names.join(", ").into(),
            is_overdue,
        }
    }

    pub fn sync_tasks_view(&self, ui: &AppWindow) {
        let t_iso = today_iso();
        let tm_iso = tomorrow_iso();
        let summary = summarize_tasks(&self.bundle.notes, &t_iso, &tm_iso);
        let urgent_count = summary.overdue_count + summary.due_today_count + summary.due_tomorrow_count;
        ui.set_tasks_urgent_count(urgent_count as i32);
        ui.set_tasks_overdue_count(summary.overdue_count as i32);
        ui.set_tasks_todo_count(summary.todo_count as i32);
        ui.set_tasks_tests_count(summary.tests_count as i32);
        ui.set_tasks_done_count(summary.done_count as i32);
        ui.set_task_summary_label(
            format!(
                "{} da fare ({} compiti, {} verifiche) · {} completati",
                summary.todo_count, summary.homework_count, summary.tests_count, summary.done_count
            )
            .into(),
        );

        let mut filtered: Vec<&crate::core::models::NoteItem> = self
            .bundle
            .notes
            .iter()
            .filter(|n| is_task(n))
            .filter(|n| match self.task_filter.as_str() {
                "todo" => !n.done,
                "test" => !n.done && n.kind == "test",
                "homework" => !n.done && n.kind == "homework",
                "done" => n.done,
                _ => true,
            })
            .collect();
        filtered.sort_by(|a, b| sort_tasks_by_urgency(a, b));

        let rows: Vec<TaskRow> = filtered
            .into_iter()
            .map(|n| self.to_task_row(n, &t_iso))
            .collect();
        ui.set_tasks_list(ModelRc::new(VecModel::from(rows)));
    }

    pub fn sync_copy_modal(&self, ui: &AppWindow) {
        let mut all_tasks: Vec<&crate::core::models::NoteItem> =
            self.bundle.notes.iter().filter(|n| is_task(n)).collect();
        all_tasks.sort_by(|a, b| sort_tasks_by_urgency(a, b));

        let rows: Vec<CopyTaskRow> = all_tasks
            .iter()
            .map(|t| {
                let subj = get_note_subject(t, &self.bundle.slots);
                let kind = if t.kind == "test" { "VERIFICA" } else { "COMPITO" };
                let date = t
                    .note_date
                    .as_deref()
                    .map(format_readable_it)
                    .unwrap_or_else(|| "Senza data".into());
                CopyTaskRow {
                    id: t.id as i32,
                    selected: self.copy_selected_ids.contains(&t.id),
                    title: format!("{} · {}", kind, if subj.is_empty() { "Generale" } else { &subj }).into(),
                    subtitle: format!("{} — {}", date, t.content).into(),
                }
            })
            .collect();

        let selected: Vec<crate::core::models::NoteItem> = all_tasks
            .into_iter()
            .filter(|t| self.copy_selected_ids.contains(&t.id))
            .cloned()
            .collect();

        let preview = format_tasks_for_llm(
            &selected,
            &self.bundle.slots,
            &self.bundle.attachments,
            &self.copy_group_by,
            self.copy_include_header,
            self.copy_include_attachments,
            &today_iso(),
            &tomorrow_iso(),
        );

        ui.set_copy_group_by(self.copy_group_by.clone().into());
        ui.set_copy_include_header(self.copy_include_header);
        ui.set_copy_include_attachments(self.copy_include_attachments);
        ui.set_copy_task_rows(ModelRc::new(VecModel::from(rows)));
        ui.set_copy_preview_text(preview.into());
    }

    pub fn sync_backpack_view(&self, ui: &AppWindow) {
        let target_dt = add_days(today_local(), 1);
        let target_iso = to_iso(target_dt);
        let target_day = day_name_it(target_dt);
        let list = build_packing_list(
            &target_iso,
            target_day,
            &self.bundle.settings,
            &self.bundle.slots,
            &self.bundle.substitutions,
            &self.bundle.vacations,
            &self.bundle.materials,
            &self.bundle.packed_items,
        );

        let packed_count = list.items.iter().filter(|i| i.packed).count();
        let total_items = list.items.len();
        let progress = if total_items == 0 {
            0.0
        } else {
            (packed_count as f32 / total_items as f32).clamp(0.0, 1.0)
        };
        ui.set_backpack_date_label(format!("Domani ({})", format_readable_it(&target_iso)).into());
        ui.set_backpack_progress_label(format!("{}/{} pronti", packed_count, total_items).into());
        ui.set_backpack_progress(progress);
        ui.set_backpack_all_packed(total_items > 0 && packed_count >= total_items);

        let pack_rows: Vec<PackingRow> = list
            .items
            .into_iter()
            .map(|e| {
                let hrs: Vec<String> = e.hours.iter().map(|h| format!("{}ª", h)).collect();
                PackingRow {
                    material_id: e.material_id as i32,
                    subject: e.subject.into(),
                    item: e.item.into(),
                    hours_label: hrs.join(", ").into(),
                    bg_color: slint_color(&e.color),
                    packed: e.packed,
                }
            })
            .collect();
        ui.set_packing_list(ModelRc::new(VecModel::from(pack_rows)));

        let diff = build_backpack_diff(
            today_local(),
            &self.bundle.settings,
            &self.bundle.slots,
            &self.bundle.substitutions,
            &self.bundle.vacations,
            &self.bundle.materials,
            &self.bundle.packed_items,
        );
        let mut diff_rows = Vec::new();
        for e in diff.to_remove {
            diff_rows.push(DiffRow { kind: "remove".into(), subject: e.subject.into(), item: e.item.into() });
        }
        for e in diff.to_add {
            diff_rows.push(DiffRow { kind: "add".into(), subject: e.subject.into(), item: e.item.into() });
        }
        for e in diff.keep {
            diff_rows.push(DiffRow { kind: "keep".into(), subject: e.subject.into(), item: e.item.into() });
        }
        ui.set_diff_rows(ModelRc::new(VecModel::from(diff_rows)));

        let mat_rows: Vec<MaterialRow> = self
            .bundle
            .materials
            .iter()
            .map(|m| {
                let scope = match m.day.as_deref() {
                    Some(d) if !d.is_empty() => match m.hour {
                        Some(h) if h > 0 => format!("{} · {}ª ora", d, h),
                        _ => d.to_string(),
                    },
                    _ => "Ogni lezione".to_string(),
                };
                MaterialRow {
                    id: m.id as i32,
                    subject: m.subject.clone().into(),
                    item: m.item.clone().into(),
                    scope_label: scope.into(),
                }
            })
            .collect();
        ui.set_materials_list(ModelRc::new(VecModel::from(mat_rows)));
    }

    pub fn sync_grades_view(&self, ui: &AppWindow) {
        let filtered_grades: Vec<_> = self
            .bundle
            .grades
            .iter()
            .filter(|g| self.selected_period == 0 || g.period == self.selected_period)
            .cloned()
            .collect();

        let period_label = match self.selected_period {
            1 => "1° Periodo",
            2 => "2° Periodo",
            _ => "Intero anno",
        };
        ui.set_grades_period_label(period_label.into());
        let stats = compute_weighted_average(&filtered_grades);
        ui.set_overall_avg_label(format_average(stats.average).into());
        ui.set_overall_avg_passing(stats.average.map(|a| a >= 6.0).unwrap_or(true));
        ui.set_grades_count_label(format!("{} voti nel periodo selezionato", stats.count).into());

        let summaries =
            summarize_grades_by_subject(&self.bundle.grades, &self.bundle.slots, self.selected_period);
        let failing_count = summaries
            .iter()
            .filter(|s| s.count > 0 && s.average.unwrap_or(6.0) < 6.0)
            .count();
        ui.set_grades_failing_count(failing_count as i32);
        let sg_rows: Vec<SubjectGradeRow> = summaries
            .into_iter()
            .map(|s| {
                let needed_label = if s.count > 0 && s.average.unwrap_or(6.0) < 6.0 {
                    format!("Serve {:.2} per 6", s.needed_for_6)
                } else {
                    String::new()
                };
                SubjectGradeRow {
                    subject: s.subject.into(),
                    color: slint_color(&s.color),
                    avg_label: format_average(s.average).into(),
                    count_label: format!("{} voti", s.count).into(),
                    needed_label: needed_label.into(),
                    is_passing: s.average.map(|a| a >= 6.0).unwrap_or(true),
                    has_grades: s.count > 0,
                }
            })
            .collect();
        ui.set_subject_grades(ModelRc::new(VecModel::from(sg_rows)));

        let entry_rows: Vec<GradeEntryRow> = filtered_grades
            .into_iter()
            .take(40)
            .map(|g| {
                let kind_lbl = match g.kind.as_str() {
                    "orale" => "Orale",
                    "pratico" => "Pratico",
                    _ => "Scritto",
                };
                GradeEntryRow {
                    id: g.id as i32,
                    subject: g.subject.into(),
                    value_label: format_grade_display(g.value).into(),
                    weight_label: format!("peso {:.1}", g.weight).into(),
                    kind_label: kind_lbl.into(),
                    date_label: format_day_month(&g.grade_date).into(),
                    period: g.period,
                    note: g.note.into(),
                    is_passing: g.value >= 6.0,
                }
            })
            .collect();
        ui.set_grades_entries(ModelRc::new(VecModel::from(entry_rows)));

        let ab_sum = summarize_absences(&self.bundle.absences, self.bundle.settings.max_absences);
        ui.set_absence_days_short(format!("{}", ab_sum.total_absence_days).into());
        ui.set_absence_remaining_short(format!("{} gg", ab_sum.remaining_days).into());
        ui.set_absence_percent_used((ab_sum.percent_used as f32 / 100.0).clamp(0.0, 1.0));
        ui.set_absence_stats_label(
            format!(
                "{} assenze ({}h) · {} ritardi · {} uscite",
                ab_sum.total_absence_days,
                ab_sum.total_absence_hours,
                ab_sum.late_count,
                ab_sum.early_exit_count
            )
            .into(),
        );
        ui.set_absence_remaining_label(
            format!(
                "Rimangono {} giorni su {} ({}% usato) · {} da giustificare",
                ab_sum.remaining_days,
                self.bundle.settings.max_absences,
                ab_sum.percent_used,
                ab_sum.unjustified_count
            )
            .into(),
        );

        let ab_rows: Vec<AbsenceRow> = self
            .bundle
            .absences
            .iter()
            .map(|a| {
                let kind_label = match a.kind.as_str() {
                    "late" => "Ritardo",
                    "early_exit" => "Uscita anticipata",
                    _ => "Assenza",
                };
                AbsenceRow {
                    id: a.id as i32,
                    kind_label: kind_label.into(),
                    date_label: format_readable_it(&a.absence_date).into(),
                    hours_label: format!("{}h", a.hours).into(),
                    subject: a.subject.clone().into(),
                    justified: a.justified,
                    note: a.note.clone().into(),
                }
            })
            .collect();
        ui.set_absences_list(ModelRc::new(VecModel::from(ab_rows)));
    }

    pub fn sync_ai_view(&self, ui: &AppWindow) {
        let bubbles: Vec<AiChatBubble> = self
            .ai_history
            .iter()
            .enumerate()
            .map(|(idx, m)| AiChatBubble {
                is_user: m.role == "user",
                text: m.text.clone().into(),
                actions_text: self
                    .ai_actions
                    .get(idx)
                    .cloned()
                    .unwrap_or_default()
                    .into(),
            })
            .collect();
        ui.set_ai_messages(ModelRc::new(VecModel::from(bubbles)));
        ui.set_ai_can_undo(self.ai_undo_snapshot.is_some());
    }
}
