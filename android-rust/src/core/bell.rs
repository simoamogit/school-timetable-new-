use crate::core::models::{BellEntry, BellScheduleConfig, Substitution};

pub fn parse_time_to_minutes(hhmm: &str) -> Option<i32> {
    let trimmed = hhmm.trim();
    let mut parts = trimmed.split(':');
    let h: i32 = parts.next()?.parse().ok()?;
    let m: i32 = parts.next()?.parse().ok()?;
    if parts.next().is_some() || !(0..=23).contains(&h) || !(0..=59).contains(&m) {
        return None;
    }
    Some(h * 60 + m)
}

pub fn minutes_to_time(total_minutes: i32) -> String {
    let clamped = total_minutes.clamp(0, 23 * 60 + 59);
    format!("{:02}:{:02}", clamped / 60, clamped % 60)
}

pub fn default_slot_times(hour: i32) -> BellEntry {
    let start_min = (7 + hour) * 60;
    BellEntry {
        hour,
        start: minutes_to_time(start_min),
        end: minutes_to_time(start_min + 60),
    }
}

pub fn get_bell_entry_for_hour(
    schedule: &BellScheduleConfig,
    hour: i32,
    day: Option<&str>,
) -> BellEntry {
    let list = day
        .and_then(|d| schedule.by_day.get(d))
        .filter(|v| !v.is_empty())
        .unwrap_or(&schedule.default);

    if let Some(found) = list.iter().find(|e| e.hour == hour) {
        if let (Some(s), Some(e)) = (
            parse_time_to_minutes(&found.start),
            parse_time_to_minutes(&found.end),
        ) {
            if e > s {
                return BellEntry {
                    hour,
                    start: minutes_to_time(s),
                    end: minutes_to_time(e),
                };
            }
        }
    }
    default_slot_times(hour)
}

#[derive(Debug, Clone)]
pub struct ResolvedBellSlot {
    pub hour: i32,
    pub start_min: i32,
    pub end_min: i32,
    pub start: String,
    pub end: String,
    pub skipped: bool,
}

fn schedule_change_kind(sub: &Substitution) -> Option<(&'static str, &'static str)> {
    match sub.substitute.trim().to_lowercase().as_str() {
        "entrata posticipata" => Some(("late_entry", "entry")),
        "entrata anticipata" => Some(("early_entry", "entry")),
        "uscita anticipata" => Some(("early_exit", "exit")),
        "uscita posticipata" => Some(("late_exit", "exit")),
        _ => None,
    }
}

fn extract_time_from_note(note: &str) -> Option<i32> {
    let bytes = note.as_bytes();
    for i in 0..bytes.len().saturating_sub(4) {
        if bytes[i].is_ascii_digit()
            && bytes[i + 1].is_ascii_digit()
            && bytes[i + 2] == b':'
            && bytes[i + 3].is_ascii_digit()
            && bytes[i + 4].is_ascii_digit()
        {
            if let Some(min) = parse_time_to_minutes(&note[i..i + 5]) {
                return Some(min);
            }
        }
    }
    None
}

pub fn resolve_day_timeline(
    schedule: &BellScheduleConfig,
    day: &str,
    hours: &[i32],
    date_iso: &str,
    substitutions: &[Substitution],
) -> Vec<ResolvedBellSlot> {
    let mut entries: Vec<ResolvedBellSlot> = hours
        .iter()
        .map(|&h| {
            let e = get_bell_entry_for_hour(schedule, h, Some(day));
            let s = parse_time_to_minutes(&e.start).unwrap_or((7 + h) * 60);
            let en = parse_time_to_minutes(&e.end).unwrap_or(s + 60);
            ResolvedBellSlot {
                hour: h,
                start_min: s,
                end_min: en,
                start: e.start,
                end: e.end,
                skipped: false,
            }
        })
        .collect();
    entries.sort_by_key(|e| e.start_min);

    let mut changes: Vec<&Substitution> = substitutions
        .iter()
        .filter(|s| s.sub_date == date_iso && schedule_change_kind(s).is_some())
        .collect();
    changes.sort_by(|a, b| b.id.cmp(&a.id));

    let entry_change = changes
        .iter()
        .copied()
        .find(|s| schedule_change_kind(s).map(|k| k.1) == Some("entry"));
    let exit_change = changes
        .iter()
        .copied()
        .find(|s| schedule_change_kind(s).map(|k| k.1) == Some("exit"));

    if let Some(ch) = entry_change {
        let kind = schedule_change_kind(ch).map(|k| k.0).unwrap_or("");
        if let Some(t) = extract_time_from_note(&ch.note) {
            if kind == "late_entry" {
                for e in &mut entries {
                    if t >= e.end_min {
                        e.skipped = true;
                    } else if t > e.start_min && t < e.end_min {
                        e.start_min = t;
                        e.start = minutes_to_time(t);
                    }
                }
            } else if kind == "early_entry" {
                if let Some(first) = entries.first_mut() {
                    if t < first.end_min {
                        first.start_min = t;
                        first.start = minutes_to_time(t);
                    }
                }
            }
        } else if kind == "late_entry" && ch.hour > 0 {
            let h_to = ch.hour_to.unwrap_or(ch.hour);
            for e in &mut entries {
                if e.hour >= ch.hour && e.hour <= h_to {
                    e.skipped = true;
                }
            }
        }
    }

    if let Some(ch) = exit_change {
        let kind = schedule_change_kind(ch).map(|k| k.0).unwrap_or("");
        if let Some(t) = extract_time_from_note(&ch.note) {
            if kind == "early_exit" {
                for e in &mut entries {
                    if t <= e.start_min {
                        e.skipped = true;
                    } else if t > e.start_min && t < e.end_min {
                        e.end_min = t;
                        e.end = minutes_to_time(t);
                    }
                }
            } else if kind == "late_exit" {
                if let Some(last) = entries.iter_mut().rev().find(|e| !e.skipped) {
                    if t > last.start_min {
                        last.end_min = t;
                        last.end = minutes_to_time(t);
                    }
                }
            }
        } else if kind == "early_exit" && ch.hour > 0 {
            let h_to = ch.hour_to.unwrap_or(ch.hour);
            for e in &mut entries {
                if e.hour >= ch.hour && e.hour <= h_to {
                    e.skipped = true;
                }
            }
        }
    }

    entries
}

#[derive(Debug, Clone, PartialEq)]
pub enum LiveBellStatus {
    BeforeSchool {
        next_hour: i32,
        next_bell_time: String,
        remaining_sec: i32,
    },
    InLesson {
        current_hour: i32,
        start: String,
        end: String,
        remaining_sec: i32,
        progress: f32,
    },
    InBreak {
        next_hour: i32,
        start: String,
        end: String,
        remaining_sec: i32,
        is_long_break: bool,
        progress: f32,
    },
    AfterSchool {
        last_bell_time: String,
    },
    NoLessons,
}

pub fn format_countdown(remaining_seconds: i32) -> String {
    let sec = remaining_seconds.max(0);
    if sec >= 3600 {
        format!("{}h {:02}m", sec / 3600, (sec % 3600) / 60)
    } else {
        format!("{:02}:{:02}", sec / 60, sec % 60)
    }
}

pub fn get_live_bell_status_at(
    schedule: &BellScheduleConfig,
    day: &str,
    hours: &[i32],
    date_iso: &str,
    substitutions: &[Substitution],
    now_sec: i32,
    is_school_day: bool,
    is_vacation: bool,
) -> Option<LiveBellStatus> {
    if !is_school_day || is_vacation || hours.is_empty() {
        return None;
    }

    let resolved = resolve_day_timeline(schedule, day, hours, date_iso, substitutions);
    let active: Vec<&ResolvedBellSlot> = resolved.iter().filter(|e| !e.skipped).collect();
    if active.is_empty() {
        return Some(LiveBellStatus::NoLessons);
    }

    let first = active[0];
    let last = active[active.len() - 1];
    let first_start = first.start_min * 60;
    if now_sec < first_start {
        return Some(LiveBellStatus::BeforeSchool {
            next_hour: first.hour,
            next_bell_time: first.start.clone(),
            remaining_sec: first_start - now_sec,
        });
    }

    for (i, cur) in active.iter().enumerate() {
        let s = cur.start_min * 60;
        let e = cur.end_min * 60;
        if now_sec >= s && now_sec < e {
            let total = (e - s).max(1);
            return Some(LiveBellStatus::InLesson {
                current_hour: cur.hour,
                start: cur.start.clone(),
                end: cur.end.clone(),
                remaining_sec: e - now_sec,
                progress: ((now_sec - s) as f32 / total as f32).clamp(0.0, 1.0),
            });
        }
        if let Some(next) = active.get(i + 1) {
            let ns = next.start_min * 60;
            if now_sec >= e && now_sec < ns {
                let gap = (ns - e).max(1);
                return Some(LiveBellStatus::InBreak {
                    next_hour: next.hour,
                    start: cur.end.clone(),
                    end: next.start.clone(),
                    remaining_sec: ns - now_sec,
                    is_long_break: gap >= 300,
                    progress: ((now_sec - e) as f32 / gap as f32).clamp(0.0, 1.0),
                });
            }
        }
    }

    Some(LiveBellStatus::AfterSchool {
        last_bell_time: last.end.clone(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn resolves_live_bell_with_late_entry() {
        let cfg = BellScheduleConfig {
            default: vec![
                BellEntry { hour: 1, start: "08:00".into(), end: "09:00".into() },
                BellEntry { hour: 2, start: "09:00".into(), end: "10:00".into() },
                BellEntry { hour: 3, start: "10:15".into(), end: "11:15".into() },
            ],
            by_day: Default::default(),
        };
        let subs = vec![Substitution {
            id: 1,
            day: "Lunedì".into(),
            hour: 1,
            hour_to: Some(1),
            substitute: "Entrata posticipata".into(),
            sub_date: "2026-03-16".into(),
            note: "⏰ 09:00 · Assemblea".into(),
        }];
        let st = get_live_bell_status_at(
            &cfg,
            "Lunedì",
            &[1, 2, 3],
            "2026-03-16",
            &subs,
            9 * 3600 + 30 * 60,
            true,
            false,
        );
        assert!(matches!(
            st,
            Some(LiveBellStatus::InLesson {
                current_hour: 2,
                remaining_sec: 1800,
                ..
            })
        ));
        assert_eq!(format_countdown(125), "02:05");
        assert_eq!(format_countdown(3665), "1h 01m");
    }
}
