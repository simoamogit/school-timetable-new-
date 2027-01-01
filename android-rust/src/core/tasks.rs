use crate::core::dates::{add_days, day_name_it, from_iso, to_iso};
use crate::core::materials::normalize_subject;
use crate::core::models::{NoteItem, Slot};
use chrono::NaiveDate;

pub fn is_task(note: &NoteItem) -> bool {
    note.kind == "homework" || note.kind == "test"
}

pub fn get_note_subject(note: &NoteItem, slots: &[Slot]) -> String {
    if let Some(ref s) = note.subject {
        if !s.trim().is_empty() {
            return s.trim().to_string();
        }
    }
    slots
        .iter()
        .find(|sl| sl.day == note.day && sl.hour == note.hour && sl.slot_type != "free")
        .map(|sl| sl.subject.trim().to_string())
        .unwrap_or_default()
}

pub fn sort_tasks_by_urgency(a: &NoteItem, b: &NoteItem) -> std::cmp::Ordering {
    let da = a.note_date.as_deref().unwrap_or("9999-99-99");
    let db = b.note_date.as_deref().unwrap_or("9999-99-99");
    da.cmp(db)
        .then_with(|| {
            let ka = if a.kind == "test" { 0 } else { 1 };
            let kb = if b.kind == "test" { 0 } else { 1 };
            ka.cmp(&kb)
        })
        .then_with(|| a.hour.cmp(&b.hour))
}

#[derive(Debug, Clone, Default)]
pub struct TaskSummary {
    pub todo_count: usize,
    pub done_count: usize,
    pub overdue_count: usize,
    pub due_today_count: usize,
    pub due_tomorrow_count: usize,
    pub tests_count: usize,
    pub homework_count: usize,
}

pub fn summarize_tasks(notes: &[NoteItem], today_iso: &str, tomorrow_iso: &str) -> TaskSummary {
    let mut sum = TaskSummary::default();
    for n in notes {
        if !is_task(n) {
            continue;
        }
        if n.done {
            sum.done_count += 1;
            continue;
        }
        sum.todo_count += 1;
        if n.kind == "test" {
            sum.tests_count += 1;
        } else {
            sum.homework_count += 1;
        }
        if let Some(ref d) = n.note_date {
            if d.as_str() < today_iso {
                sum.overdue_count += 1;
            } else if d == today_iso {
                sum.due_today_count += 1;
            } else if d == tomorrow_iso {
                sum.due_tomorrow_count += 1;
            }
        }
    }
    sum
}

pub fn find_subject_hours_on_day(
    subject: &str,
    day: &str,
    slots: &[Slot],
    hidden_hours: &[i32],
) -> Vec<i32> {
    let norm = normalize_subject(subject);
    if norm.is_empty() || day.is_empty() {
        return Vec::new();
    }
    let mut all_hours: Vec<i32> = slots
        .iter()
        .filter(|s| s.day == day && s.slot_type != "free" && normalize_subject(&s.subject) == norm)
        .map(|s| s.hour)
        .collect();
    all_hours.sort();
    let visible: Vec<i32> = all_hours
        .iter()
        .copied()
        .filter(|h| !hidden_hours.contains(h))
        .collect();
    if visible.is_empty() {
        all_hours
    } else {
        visible
    }
}

pub fn next_school_day_after(base: NaiveDate, school_days: &[String]) -> NaiveDate {
    for i in 1..=14 {
        let dt = add_days(base, i);
        if school_days.is_empty() || school_days.iter().any(|d| d == day_name_it(dt)) {
            return dt;
        }
    }
    add_days(base, 1)
}

pub fn next_lesson_date(
    subject: &str,
    from: NaiveDate,
    slots: &[Slot],
    hidden_hours: &[i32],
    school_days: &[String],
    max_lookahead: i64,
) -> NaiveDate {
    let norm = normalize_subject(subject);
    let has_slots = !norm.is_empty()
        && slots.iter().any(|s| {
            s.slot_type != "free"
                && !hidden_hours.contains(&s.hour)
                && (school_days.is_empty() || school_days.iter().any(|d| d == &s.day))
                && normalize_subject(&s.subject) == norm
        });

    for i in 1..=max_lookahead {
        let dt = add_days(from, i);
        let day = day_name_it(dt);
        if !school_days.is_empty() && !school_days.iter().any(|d| d == day) {
            continue;
        }
        if has_slots {
            if !find_subject_hours_on_day(subject, day, slots, hidden_hours).is_empty() {
                return dt;
            }
        } else {
            return dt;
        }
    }
    add_days(from, 1)
}

#[derive(Debug, Clone)]
pub struct RescheduleTarget {
    pub note_date: String,
    pub day: String,
    pub hour: i32,
    pub subject: Option<String>,
}

pub fn compute_reschedule_target(
    task: &NoteItem,
    mode: &str,
    today_iso: &str,
    slots: &[Slot],
    hidden_hours: &[i32],
    school_days: &[String],
) -> Option<RescheduleTarget> {
    let subj = get_note_subject(task, slots);
    let anchor_iso = task
        .note_date
        .as_deref()
        .filter(|d| !d.is_empty() && *d >= today_iso)
        .unwrap_or(today_iso);
    let anchor = from_iso(anchor_iso)?;

    let target_dt = if mode == "next_day" {
        next_school_day_after(anchor, school_days)
    } else {
        next_lesson_date(&subj, anchor, slots, hidden_hours, school_days, 28)
    };
    let day = day_name_it(target_dt).to_string();
    let hours = find_subject_hours_on_day(&subj, &day, slots, hidden_hours);
    let hour = hours.first().copied().unwrap_or(task.hour.max(1));

    Some(RescheduleTarget {
        note_date: to_iso(target_dt),
        day,
        hour,
        subject: if subj.is_empty() {
            task.subject.clone()
        } else {
            Some(subj)
        },
    })
}

pub fn generate_recurring_dates(
    start_iso: &str,
    recurrence: &str,
    count: usize,
    subject: &str,
    slots: &[Slot],
    hidden_hours: &[i32],
    school_days: &[String],
) -> Vec<String> {
    let safe_count = count.clamp(1, 12);
    if recurrence == "none" || safe_count == 1 {
        return vec![start_iso.to_string()];
    }
    let Some(start) = from_iso(start_iso) else {
        return vec![start_iso.to_string()];
    };

    if recurrence == "every_lesson" {
        let mut out = vec![start_iso.to_string()];
        let mut cursor = start;
        for _ in 1..safe_count {
            let nxt = next_lesson_date(subject, cursor, slots, hidden_hours, school_days, 90);
            let iso = to_iso(nxt);
            if iso == *out.last().unwrap() {
                break;
            }
            out.push(iso);
            cursor = nxt;
        }
        return out;
    }

    let step = if recurrence == "biweekly" { 14 } else { 7 };
    let mut out = vec![start_iso.to_string()];
    for i in 1..safe_count {
        let cand = add_days(start, step * i as i64);
        if school_days.is_empty() || school_days.iter().any(|d| d == day_name_it(cand)) {
            out.push(to_iso(cand));
        } else {
            out.push(to_iso(next_school_day_after(cand, school_days)));
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn generates_weekly_and_lesson_recurrence() {
        let school_days = vec!["Lunedì".into(), "Mercoledì".into(), "Venerdì".into()];
        let slots = vec![
            Slot { day: "Lunedì".into(), hour: 2, subject: "Matematica".into(), color: "#DCE1FF".into(), slot_type: "subject".into(), room: "".into() },
            Slot { day: "Mercoledì".into(), hour: 1, subject: "Matematica".into(), color: "#DCE1FF".into(), slot_type: "subject".into(), room: "".into() },
        ];
        let weekly = generate_recurring_dates("2026-03-16", "weekly", 3, "Matematica", &slots, &[], &school_days);
        assert_eq!(weekly, vec!["2026-03-16", "2026-03-23", "2026-03-30"]);
        let by_lesson = generate_recurring_dates("2026-03-16", "every_lesson", 3, "Matematica", &slots, &[], &school_days);
        assert_eq!(by_lesson, vec!["2026-03-16", "2026-03-18", "2026-03-23"]);
    }
}
