use crate::core::dates::{format_full_it, format_readable_it};
use crate::core::models::{Attachment, NoteItem, Slot};
use crate::core::tasks::{get_note_subject, is_task, sort_tasks_by_urgency};
use std::collections::BTreeMap;

fn format_single_line(
    task: &NoteItem,
    slots: &[Slot],
    attachments: &[Attachment],
    group_by: &str,
    include_attachments: bool,
) -> String {
    let kind_label = if task.kind == "test" { "VERIFICA" } else { "COMPITO" };
    let status = if task.done { "[FATTO]" } else { "[ ]" };
    let subject = get_note_subject(task, slots);
    let date_text = task
        .note_date
        .as_deref()
        .filter(|d| !d.is_empty())
        .map(format_readable_it)
        .unwrap_or_default();

    let mut tags = vec![kind_label.to_string()];
    if group_by != "subject" && !subject.is_empty() {
        tags.push(subject);
    }
    if group_by != "date" && !date_text.is_empty() {
        tags.push(date_text);
    }
    if task.hour > 0 {
        tags.push(format!("{}ª ora", task.hour));
    }

    let body = task
        .content
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ");
    let mut line = format!("- {} **{}**: {}", status, tags.join(" · "), body);

    if include_attachments {
        let names: Vec<&str> = attachments
            .iter()
            .filter(|a| a.note_id == task.id && !a.filename.trim().is_empty())
            .map(|a| a.filename.as_str())
            .collect();
        if !names.is_empty() {
            line.push_str(&format!(" *(Allegati: {})*", names.join(", ")));
        }
    }
    line
}

pub fn format_tasks_for_llm(
    tasks: &[NoteItem],
    slots: &[Slot],
    attachments: &[Attachment],
    group_by: &str,
    include_header: bool,
    include_attachments: bool,
    today_iso: &str,
    tomorrow_iso: &str,
) -> String {
    let mut valid: Vec<&NoteItem> = tasks.iter().filter(|t| is_task(t)).collect();
    if valid.is_empty() {
        return String::new();
    }
    valid.sort_by(|a, b| sort_tasks_by_urgency(a, b));

    let mut parts: Vec<String> = Vec::new();
    if include_header {
        let hw = valid.iter().filter(|t| t.kind == "homework").count();
        let tests = valid.iter().filter(|t| t.kind == "test").count();
        let mut bits = Vec::new();
        if hw > 0 {
            bits.push(format!("{} {}", hw, if hw == 1 { "compito" } else { "compiti" }));
        }
        if tests > 0 {
            bits.push(format!("{} {}", tests, if tests == 1 { "verifica" } else { "verifiche" }));
        }
        let date_suffix = if !today_iso.is_empty() {
            format!(" (aggiornato al {})", format_full_it(today_iso))
        } else {
            String::new()
        };
        parts.push(format!("# Compiti e verifiche{}", date_suffix));
        if !bits.is_empty() {
            parts.push(format!("Totale: {}", bits.join(", ")));
        }
        parts.push(String::new());
    }

    if group_by == "subject" {
        let mut groups: BTreeMap<String, Vec<&NoteItem>> = BTreeMap::new();
        for t in &valid {
            let subj = get_note_subject(t, slots);
            let key = if subj.is_empty() {
                "Altro".to_string()
            } else {
                subj
            };
            groups.entry(key).or_default().push(*t);
        }
        let mut keys: Vec<String> = groups.keys().cloned().collect();
        keys.sort_by(|a, b| {
            if a == "Altro" {
                std::cmp::Ordering::Greater
            } else if b == "Altro" {
                std::cmp::Ordering::Less
            } else {
                a.to_lowercase().cmp(&b.to_lowercase())
            }
        });
        for k in keys {
            parts.push(format!("## {}", k));
            for t in &groups[&k] {
                parts.push(format_single_line(t, slots, attachments, "subject", include_attachments));
            }
            parts.push(String::new());
        }
    } else {
        let mut groups: BTreeMap<String, Vec<&NoteItem>> = BTreeMap::new();
        for t in &valid {
            let key = t
                .note_date
                .as_deref()
                .filter(|d| !d.is_empty())
                .unwrap_or("9999-99-99")
                .to_string();
            groups.entry(key).or_default().push(*t);
        }
        for (key, list) in groups {
            let heading = if key == "9999-99-99" {
                "Senza data".to_string()
            } else {
                let readable = format_readable_it(&key);
                if !today_iso.is_empty() && key.as_str() < today_iso {
                    format!("In ritardo — {}", readable)
                } else if !today_iso.is_empty() && key == today_iso {
                    format!("Oggi — {}", readable)
                } else if !tomorrow_iso.is_empty() && key == tomorrow_iso {
                    format!("Domani — {}", readable)
                } else {
                    readable
                }
            };
            parts.push(format!("## {}", heading));
            for t in list {
                parts.push(format_single_line(t, slots, attachments, "date", include_attachments));
            }
            parts.push(String::new());
        }
    }

    parts.join("\n").trim().to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn formats_markdown_grouped_by_date() {
        let tasks = vec![
            NoteItem {
                id: 1,
                day: "Lunedì".into(),
                hour: 2,
                content: "Esercizi pag. 42".into(),
                note_date: Some("2026-03-16".into()),
                kind: "homework".into(),
                done: false,
                subject: Some("Matematica".into()),
            },
            NoteItem {
                id: 2,
                day: "Martedì".into(),
                hour: 3,
                content: "Verifica derivate".into(),
                note_date: Some("2026-03-17".into()),
                kind: "test".into(),
                done: true,
                subject: Some("Matematica".into()),
            },
        ];
        let atts = vec![Attachment {
            id: 9,
            note_id: 1,
            filename: "scheda.pdf".into(),
            mime_type: "application/pdf".into(),
            size_bytes: 1200,
        }];
        let out = format_tasks_for_llm(&tasks, &[], &atts, "date", true, true, "2026-03-16", "2026-03-17");
        assert!(out.contains("# Compiti e verifiche (aggiornato al 16/03/2026)"));
        assert!(out.contains("## Oggi — Lun 16 mar"));
        assert!(out.contains("*(Allegati: scheda.pdf)*"));
        assert!(out.contains("## Domani — Mar 17 mar"));
        assert!(out.contains("- [FATTO] **VERIFICA · Matematica · 3ª ora**: Verifica derivate"));
    }
}
