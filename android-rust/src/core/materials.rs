use crate::core::dates::{add_days, day_name_it, to_iso};
use crate::core::models::{Material, PackedItem, Slot, Substitution, UserSettings, Vacation};
use chrono::NaiveDate;
use std::collections::{HashMap, HashSet};

pub fn normalize_subject(s: &str) -> String {
    s.trim().to_lowercase()
}

pub fn get_unique_subjects(slots: &[Slot]) -> Vec<(String, String)> {
    let mut map: HashMap<String, (String, String)> = HashMap::new();
    for s in slots {
        if s.slot_type == "free" {
            continue;
        }
        let name = s.subject.trim();
        if name.is_empty() {
            continue;
        }
        let key = normalize_subject(name);
        map.entry(key)
            .or_insert_with(|| (name.to_string(), s.color.clone()));
    }
    let mut list: Vec<(String, String)> = map.into_values().collect();
    list.sort_by(|a, b| a.0.to_lowercase().cmp(&b.0.to_lowercase()));
    list
}

pub fn get_materials_for_slot<'a>(
    subject: &str,
    day: &str,
    hour: i32,
    materials: &'a [Material],
) -> Vec<&'a Material> {
    let key = normalize_subject(subject);
    if key.is_empty() {
        return Vec::new();
    }
    materials
        .iter()
        .filter(|m| {
            if normalize_subject(&m.subject) != key {
                return false;
            }
            match m.day.as_deref() {
                None | Some("") => true,
                Some(md) if md == day => match m.hour {
                    Some(mh) if mh > 0 => mh == hour,
                    _ => true,
                },
                _ => false,
            }
        })
        .collect()
}

#[derive(Debug, Clone)]
pub struct PackingEntry {
    pub material_id: i64,
    pub subject: String,
    pub item: String,
    pub color: String,
    pub hours: Vec<i32>,
    pub packed: bool,
}

#[derive(Debug, Clone, Default)]
pub struct PackingList {
    pub is_school_day: bool,
    pub vacation_name: Option<String>,
    pub items: Vec<PackingEntry>,
}

pub fn build_packing_list(
    date_iso: &str,
    day_name: &str,
    settings: &UserSettings,
    slots: &[Slot],
    substitutions: &[Substitution],
    vacations: &[Vacation],
    materials: &[Material],
    packed_items: &[PackedItem],
) -> PackingList {
    let is_school_day = settings.school_days.iter().any(|d| d == day_name);
    let vacation = vacations
        .iter()
        .find(|v| date_iso >= v.start_date.as_str() && date_iso <= v.end_date.as_str());

    if !is_school_day || vacation.is_some() {
        return PackingList {
            is_school_day,
            vacation_name: vacation.map(|v| v.name.clone()),
            items: Vec::new(),
        };
    }

    let packed_set: HashSet<i64> = packed_items
        .iter()
        .filter(|p| p.pack_date == date_iso && p.packed)
        .map(|p| p.material_id)
        .collect();

    let mut by_id: HashMap<i64, PackingEntry> = HashMap::new();
    let max_hour = settings.hours_per_day.clamp(1, 10);

    for hour in 1..=max_hour {
        if settings.hidden_hours.contains(&hour) {
            continue;
        }
        let slot = match slots.iter().find(|s| s.day == day_name && s.hour == hour) {
            Some(s) if s.slot_type != "free" && !s.subject.trim().is_empty() => s,
            _ => continue,
        };
        let has_sub = substitutions.iter().any(|sub| {
            sub.day == day_name
                && sub.sub_date == date_iso
                && sub.hour > 0
                && sub.hour <= hour
                && sub.hour_to.unwrap_or(sub.hour) >= hour
        });
        if has_sub {
            continue;
        }
        for m in get_materials_for_slot(&slot.subject, day_name, hour, materials) {
            if let Some(entry) = by_id.get_mut(&m.id) {
                if !entry.hours.contains(&hour) {
                    entry.hours.push(hour);
                }
            } else {
                by_id.insert(
                    m.id,
                    PackingEntry {
                        material_id: m.id,
                        subject: slot.subject.trim().to_string(),
                        item: m.item.clone(),
                        color: slot.color.clone(),
                        hours: vec![hour],
                        packed: packed_set.contains(&m.id),
                    },
                );
            }
        }
    }

    let mut items: Vec<PackingEntry> = by_id.into_values().collect();
    items.sort_by(|a, b| {
        a.hours
            .first()
            .cmp(&b.hours.first())
            .then_with(|| a.item.to_lowercase().cmp(&b.item.to_lowercase()))
    });

    PackingList {
        is_school_day: true,
        vacation_name: None,
        items,
    }
}

pub struct BackpackDiff {
    pub from_iso: Option<String>,
    pub from_day: Option<String>,
    pub to_iso: Option<String>,
    pub to_day: Option<String>,
    pub to_remove: Vec<PackingEntry>,
    pub to_add: Vec<PackingEntry>,
    pub keep: Vec<PackingEntry>,
}

fn find_school_day_near(
    start: NaiveDate,
    direction: i64,
    settings: &UserSettings,
    vacations: &[Vacation],
) -> Option<(String, &'static str)> {
    if settings.school_days.is_empty() {
        return None;
    }
    for offset in 0..=14 {
        let dt = add_days(start, offset * direction);
        let iso = to_iso(dt);
        let day = day_name_it(dt);
        let is_school = settings.school_days.iter().any(|d| d == day);
        let is_vac = vacations
            .iter()
            .any(|v| iso.as_str() >= v.start_date.as_str() && iso.as_str() <= v.end_date.as_str());
        if is_school && !is_vac {
            return Some((iso, day));
        }
    }
    None
}

fn diff_key(e: &PackingEntry) -> String {
    format!("{}::{}", normalize_subject(&e.subject), normalize_subject(&e.item))
}

pub fn build_backpack_diff(
    today: NaiveDate,
    settings: &UserSettings,
    slots: &[Slot],
    substitutions: &[Substitution],
    vacations: &[Vacation],
    materials: &[Material],
    packed_items: &[PackedItem],
) -> BackpackDiff {
    let from = find_school_day_near(today, -1, settings, vacations);
    let to = find_school_day_near(add_days(today, 1), 1, settings, vacations);

    let from_list = match &from {
        Some((iso, day)) => build_packing_list(
            iso,
            day,
            settings,
            slots,
            substitutions,
            vacations,
            materials,
            packed_items,
        ),
        None => PackingList::default(),
    };
    let to_list = match &to {
        Some((iso, day)) => build_packing_list(
            iso,
            day,
            settings,
            slots,
            substitutions,
            vacations,
            materials,
            packed_items,
        ),
        None => PackingList::default(),
    };

    let mut buckets: HashMap<String, Vec<PackingEntry>> = HashMap::new();
    for item in from_list.items {
        buckets.entry(diff_key(&item)).or_default().push(item);
    }

    let mut to_add = Vec::new();
    let mut keep = Vec::new();
    for item in to_list.items {
        let k = diff_key(&item);
        if let Some(list) = buckets.get_mut(&k) {
            if !list.is_empty() {
                list.remove(0);
                keep.push(item);
                continue;
            }
        }
        to_add.push(item);
    }

    let mut to_remove: Vec<PackingEntry> = buckets.into_values().flatten().collect();
    to_remove.sort_by(|a, b| a.hours.first().cmp(&b.hours.first()));

    BackpackDiff {
        from_iso: from.as_ref().map(|x| x.0.clone()),
        from_day: from.as_ref().map(|x| x.1.to_string()),
        to_iso: to.as_ref().map(|x| x.0.clone()),
        to_day: to.as_ref().map(|x| x.1.to_string()),
        to_remove,
        to_add,
        keep,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn builds_backpack_diff_correctly() {
        let settings = UserSettings::default();
        let slots = vec![
            Slot { day: "Lunedì".into(), hour: 1, subject: "Matematica".into(), color: "#DCE1FF".into(), slot_type: "subject".into(), room: "".into() },
            Slot { day: "Lunedì".into(), hour: 2, subject: "Arte".into(), color: "#FFD9E4".into(), slot_type: "subject".into(), room: "".into() },
            Slot { day: "Martedì".into(), hour: 1, subject: "Matematica".into(), color: "#DCE1FF".into(), slot_type: "subject".into(), room: "".into() },
            Slot { day: "Martedì".into(), hour: 2, subject: "Fisica".into(), color: "#C2E8FF".into(), slot_type: "subject".into(), room: "".into() },
        ];
        let mats = vec![
            Material { id: 1, subject: "Matematica".into(), item: "Calcolatrice".into(), day: None, hour: None },
            Material { id: 2, subject: "Arte".into(), item: "Album".into(), day: None, hour: None },
            Material { id: 3, subject: "Fisica".into(), item: "Quaderno".into(), day: None, hour: None },
        ];
        let mon = NaiveDate::from_ymd_opt(2026, 3, 16).unwrap();
        let diff = build_backpack_diff(mon, &settings, &slots, &[], &[], &mats, &[]);
        assert_eq!(diff.keep.len(), 1);
        assert_eq!(diff.to_remove.len(), 1);
        assert_eq!(diff.to_remove[0].item, "Album");
        assert_eq!(diff.to_add.len(), 1);
        assert_eq!(diff.to_add[0].item, "Quaderno");
    }
}
