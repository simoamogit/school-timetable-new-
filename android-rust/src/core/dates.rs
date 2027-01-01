use chrono::{Datelike, Duration, Local, NaiveDate, Timelike};

pub const DAY_NAMES_IT: &[&str] = &[
    "Domenica",
    "Lunedì",
    "Martedì",
    "Mercoledì",
    "Giovedì",
    "Venerdì",
    "Sabato",
];

pub const WEEK_ORDER_IT: &[&str] = &[
    "Lunedì",
    "Martedì",
    "Mercoledì",
    "Giovedì",
    "Venerdì",
    "Sabato",
    "Domenica",
];

pub const SHORT_MONTHS_IT: &[&str] = &[
    "gen", "feb", "mar", "apr", "mag", "giu", "lug", "ago", "set", "ott", "nov", "dic",
];

pub const LONG_MONTHS_IT: &[&str] = &[
    "gennaio",
    "febbraio",
    "marzo",
    "aprile",
    "maggio",
    "giugno",
    "luglio",
    "agosto",
    "settembre",
    "ottobre",
    "novembre",
    "dicembre",
];

pub const SHORT_DAYS_IT: &[&str] = &["Dom", "Lun", "Mar", "Mer", "Gio", "Ven", "Sab"];

pub fn today_local() -> NaiveDate {
    Local::now().date_naive()
}

pub fn to_iso(date: NaiveDate) -> String {
    format!("{:04}-{:02}-{:02}", date.year(), date.month(), date.day())
}

pub fn from_iso(iso: &str) -> Option<NaiveDate> {
    NaiveDate::parse_from_str(iso.trim(), "%Y-%m-%d").ok()
}

pub fn add_days(date: NaiveDate, days: i64) -> NaiveDate {
    date + Duration::days(days)
}

pub fn today_iso() -> String {
    to_iso(today_local())
}

pub fn tomorrow_iso() -> String {
    to_iso(add_days(today_local(), 1))
}

pub fn day_name_it(date: NaiveDate) -> &'static str {
    DAY_NAMES_IT[date.weekday().num_days_from_sunday() as usize]
}

pub fn short_day_name_it(date: NaiveDate) -> &'static str {
    SHORT_DAYS_IT[date.weekday().num_days_from_sunday() as usize]
}

pub fn monday_of(date: NaiveDate) -> NaiveDate {
    let offset = date.weekday().num_days_from_monday() as i64;
    add_days(date, -offset)
}

pub fn week_end_iso(date: NaiveDate) -> String {
    to_iso(add_days(monday_of(date), 6))
}

/// Between 05:00 and 13:59 show "today", otherwise "tomorrow".
pub fn auto_day_view() -> &'static str {
    let hour = Local::now().hour();
    if (5..14).contains(&hour) {
        "today"
    } else {
        "tomorrow"
    }
}

pub fn format_readable_it(iso: &str) -> String {
    match from_iso(iso) {
        Some(dt) => {
            let m = SHORT_MONTHS_IT[(dt.month() - 1) as usize];
            format!("{} {} {}", short_day_name_it(dt), dt.day(), m)
        }
        None => iso.to_string(),
    }
}

pub fn format_full_it(iso: &str) -> String {
    match from_iso(iso) {
        Some(dt) => format!("{:02}/{:02}/{:04}", dt.day(), dt.month(), dt.year()),
        None => iso.to_string(),
    }
}

pub fn format_day_month(iso: &str) -> String {
    match from_iso(iso) {
        Some(dt) => format!("{:02}/{:02}", dt.day(), dt.month()),
        None => iso.to_string(),
    }
}

pub fn format_long_date_it(iso: &str) -> String {
    match from_iso(iso) {
        Some(dt) => {
            let m = LONG_MONTHS_IT[(dt.month() - 1) as usize];
            format!("{:02} {} {}", dt.day(), m, dt.year())
        }
        None => iso.to_string(),
    }
}

pub fn format_day_long_month_it(iso: &str) -> String {
    match from_iso(iso) {
        Some(dt) => {
            let m = LONG_MONTHS_IT[(dt.month() - 1) as usize];
            format!("{:02} {}", dt.day(), m)
        }
        None => iso.to_string(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_and_formats_italian_dates() {
        let dt = from_iso("2026-03-16").unwrap();
        assert_eq!(day_name_it(dt), "Lunedì");
        assert_eq!(format_readable_it("2026-03-16"), "Lun 16 mar");
        assert_eq!(format_full_it("2026-03-16"), "16/03/2026");
        assert_eq!(week_end_iso(dt), "2026-03-22");
    }
}
