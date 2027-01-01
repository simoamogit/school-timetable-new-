use crate::core::materials::normalize_subject;
use crate::core::models::{Absence, Grade, NoteItem, Slot};
use chrono::{Datelike, Local};
use std::collections::HashMap;

/// Italian quadrimestre: Period 1 = Sep..Jan (months 9..=12, 1), Period 2 = Feb..Aug (2..=8).
pub fn current_school_period() -> i32 {
    let m = Local::now().month();
    if m >= 9 || m == 1 {
        1
    } else {
        2
    }
}

pub fn normalize_grade_value(raw: &str) -> Option<f64> {
    let s = raw.trim().replace(',', ".").replace('½', ".5");
    if s.is_empty() {
        return None;
    }

    if let Some((a, b)) = s.split_once('/') {
        let va: f64 = a.trim().parse().ok()?;
        let vb: f64 = b.trim().parse().ok()?;
        let mid = (va + vb) / 2.0;
        if (0.0..=10.5).contains(&mid) {
            return Some((mid * 100.0).round() / 100.0);
        }
        return None;
    }

    if let Some(base) = s.strip_suffix('+') {
        let v: f64 = base.trim().parse().ok()?;
        let val = v + 0.25;
        if (0.0..=10.5).contains(&val) {
            return Some((val * 100.0).round() / 100.0);
        }
        return None;
    }

    if let Some(base) = s.strip_suffix('-') {
        let v: f64 = base.trim().parse().ok()?;
        let val = v - 0.25;
        if (0.0..=10.5).contains(&val) {
            return Some((val * 100.0).round() / 100.0);
        }
        return None;
    }

    let num: f64 = s.parse().ok()?;
    if (0.0..=10.5).contains(&num) {
        Some((num * 100.0).round() / 100.0)
    } else {
        None
    }
}

pub fn format_grade_display(value: f64) -> String {
    if !value.is_finite() {
        return "—".to_string();
    }
    let rounded = (value * 100.0).round() / 100.0;
    let floor = rounded.floor() as i32;
    let frac = ((rounded - floor as f64) * 100.0).round() as i32;
    match frac {
        0 => format!("{}", floor),
        25 => format!("{}+", floor),
        50 => format!("{}½", floor),
        75 => format!("{}-", floor + 1),
        _ => format!("{:.2}", rounded)
            .trim_end_matches('0')
            .trim_end_matches('.')
            .to_string(),
    }
}

pub fn format_average(avg: Option<f64>) -> String {
    match avg {
        Some(v) if v.is_finite() => format!("{:.2}", v),
        _ => "—".to_string(),
    }
}

pub struct WeightedStats {
    pub average: Option<f64>,
    pub weighted_sum: f64,
    pub total_weight: f64,
    pub count: usize,
}

pub fn compute_weighted_average(grades: &[Grade]) -> WeightedStats {
    let mut weighted_sum = 0.0;
    let mut total_weight = 0.0;
    let mut count = 0;

    for g in grades {
        if !g.value.is_finite() {
            continue;
        }
        let w = if g.weight > 0.0 { g.weight } else { 1.0 };
        weighted_sum += g.value * w;
        total_weight += w;
        count += 1;
    }

    WeightedStats {
        average: if total_weight > 0.0 {
            Some(weighted_sum / total_weight)
        } else {
            None
        },
        weighted_sum,
        total_weight,
        count,
    }
}

pub fn needed_grade_for_target(grades: &[Grade], target: f64, next_weight: f64) -> f64 {
    let stats = compute_weighted_average(grades);
    if stats.count == 0 {
        return target;
    }
    let w = if next_weight > 0.0 { next_weight } else { 1.0 };
    let needed = (target * (stats.total_weight + w) - stats.weighted_sum) / w;
    (needed * 100.0).round() / 100.0
}

pub struct SubjectGradeSummary {
    pub subject: String,
    pub color: String,
    pub grades: Vec<Grade>,
    pub average: Option<f64>,
    pub count: usize,
    pub needed_for_6: f64,
}

pub fn summarize_grades_by_subject(
    grades: &[Grade],
    slots: &[Slot],
    period: i32,
) -> Vec<SubjectGradeSummary> {
    let mut map: HashMap<String, (String, String, Vec<Grade>)> = HashMap::new();

    for s in slots {
        if s.slot_type == "free" || s.subject.trim().is_empty() {
            continue;
        }
        let key = normalize_subject(&s.subject);
        map.entry(key)
            .or_insert_with(|| (s.subject.trim().to_string(), s.color.clone(), Vec::new()));
    }

    for g in grades {
        if period != 0 && g.period != period {
            continue;
        }
        if g.subject.trim().is_empty() {
            continue;
        }
        let key = normalize_subject(&g.subject);
        map.entry(key)
            .or_insert_with(|| (g.subject.trim().to_string(), "#DCE1FF".to_string(), Vec::new()))
            .2
            .push(g.clone());
    }

    let mut out: Vec<SubjectGradeSummary> = map
        .into_values()
        .map(|(subject, color, mut g_list)| {
            g_list.sort_by(|a, b| b.grade_date.cmp(&a.grade_date).then_with(|| b.id.cmp(&a.id)));
            let stats = compute_weighted_average(&g_list);
            let needed = needed_grade_for_target(&g_list, 6.0, 1.0);
            SubjectGradeSummary {
                subject,
                color,
                grades: g_list,
                average: stats.average,
                count: stats.count,
                needed_for_6: needed,
            }
        })
        .collect();

    out.sort_by(|a, b| match (a.count > 0, b.count > 0) {
        (true, false) => std::cmp::Ordering::Less,
        (false, true) => std::cmp::Ordering::Greater,
        _ => a.subject.to_lowercase().cmp(&b.subject.to_lowercase()),
    });
    out
}

pub struct AbsenceSummary {
    pub total_absence_days: i32,
    pub total_absence_hours: i32,
    pub late_count: i32,
    pub early_exit_count: i32,
    pub unjustified_count: i32,
    pub remaining_days: i32,
    pub percent_used: i32,
}

pub fn summarize_absences(absences: &[Absence], max_absences: i32) -> AbsenceSummary {
    let safe_max = max_absences.max(1);
    let mut days = 0;
    let mut hours = 0;
    let mut lates = 0;
    let mut early = 0;
    let mut unjustified = 0;

    for a in absences {
        match a.kind.as_str() {
            "late" => lates += 1,
            "early_exit" => early += 1,
            _ => {
                days += 1;
                hours += a.hours.max(1);
            }
        }
        if !a.justified {
            unjustified += 1;
        }
    }

    AbsenceSummary {
        total_absence_days: days,
        total_absence_hours: hours,
        late_count: lates,
        early_exit_count: early,
        unjustified_count: unjustified,
        remaining_days: (safe_max - days).max(0),
        percent_used: ((days as f64 / safe_max as f64) * 100.0).round().clamp(0.0, 100.0) as i32,
    }
}

pub fn infer_grade_kind_from_test(task: &NoteItem) -> &'static str {
    let lower = task.content.to_lowercase();
    if lower.contains("orale") || lower.contains("interrogazione") || lower.contains("presentazione") {
        "orale"
    } else if lower.contains("pratic") || lower.contains("laboratorio") || lower.contains("motoria") || lower.contains("tavola") {
        "pratico"
    } else {
        "scritto"
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_italian_grade_notations() {
        assert_eq!(normalize_grade_value("7+"), Some(7.25));
        assert_eq!(normalize_grade_value("8-"), Some(7.75));
        assert_eq!(normalize_grade_value("6½"), Some(6.5));
        assert_eq!(normalize_grade_value("6/7"), Some(6.5));
        assert_eq!(format_grade_display(7.25), "7+");
        assert_eq!(format_grade_display(7.75), "8-");
        assert_eq!(format_grade_display(6.5), "6½");
    }

    #[test]
    fn computes_weighted_average_and_needed() {
        let grades = vec![
            Grade { value: 5.0, weight: 1.0, ..Default::default() },
            Grade { value: 6.0, weight: 2.0, ..Default::default() },
        ];
        let stats = compute_weighted_average(&grades);
        assert!((stats.average.unwrap() - 5.666666).abs() < 0.001);
        assert_eq!(needed_grade_for_target(&grades, 6.0, 1.0), 7.0);
    }
}
