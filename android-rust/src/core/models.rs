use serde::{Deserialize, Deserializer, Serialize};
use std::collections::HashMap;

pub const SUBJECT_COLORS: &[&str] = &[
    "#DCE1FF", // periwinkle
    "#EADDFF", // violet
    "#FFD9E4", // rose
    "#FFDAD4", // coral
    "#FFDDB8", // orange
    "#FCE5A8", // amber
    "#D9EFC0", // lime
    "#C8EFC0", // green
    "#B7EFE8", // teal
    "#C2E8FF", // sky
    "#D3DAFF", // indigo
    "#F0D9E8", // mauve
];

pub const DEFAULT_SCHOOL_DAYS: &[&str] = &[
    "Lunedì",
    "Martedì",
    "Mercoledì",
    "Giovedì",
    "Venerdì",
    "Sabato",
];

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct SessionConfig {
    pub api_url: String,
    pub token: Option<String>,
    pub username: Option<String>,
    #[serde(default)]
    pub setup_complete: bool,
    #[serde(default = "default_theme")]
    pub theme: String,
}

fn default_theme() -> String {
    "dark".to_string()
}

impl SessionConfig {
    pub fn with_default_url() -> Self {
        Self {
            api_url: "https://school-timetable-api.example.workers.dev".to_string(),
            token: None,
            username: None,
            setup_complete: false,
            theme: default_theme(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct BellEntry {
    pub hour: i32,
    pub start: String,
    pub end: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct BellScheduleConfig {
    #[serde(default)]
    pub default: Vec<BellEntry>,
    #[serde(default, rename = "byDay")]
    pub by_day: HashMap<String, Vec<BellEntry>>,
}

/// Accepts both legacy flat array `[...]` and `{ default: [...], byDay: { ... } }`.
fn deserialize_bell_schedule<'de, D>(deserializer: D) -> Result<BellScheduleConfig, D::Error>
where
    D: Deserializer<'de>,
{
    let val = serde_json::Value::deserialize(deserializer)?;
    match val {
        serde_json::Value::Array(arr) => {
            let entries: Vec<BellEntry> =
                serde_json::from_value(serde_json::Value::Array(arr)).unwrap_or_default();
            Ok(BellScheduleConfig {
                default: entries,
                by_day: HashMap::new(),
            })
        }
        serde_json::Value::Object(_) => {
            Ok(serde_json::from_value(val).unwrap_or_default())
        }
        _ => Ok(BellScheduleConfig::default()),
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UserSettings {
    #[serde(default, rename = "setupComplete")]
    pub setup_complete: bool,
    #[serde(default, rename = "schoolDays")]
    pub school_days: Vec<String>,
    #[serde(default = "default_hours_per_day", rename = "hoursPerDay")]
    pub hours_per_day: i32,
    #[serde(default)]
    pub locked: bool,
    #[serde(default = "default_theme")]
    pub theme: String,
    #[serde(default = "default_avatar_color", rename = "avatarColor")]
    pub avatar_color: String,
    #[serde(default, rename = "hiddenHours")]
    pub hidden_hours: Vec<i32>,
    #[serde(default, rename = "bellSchedule", deserialize_with = "deserialize_bell_schedule")]
    pub bell_schedule: BellScheduleConfig,
    #[serde(default = "default_max_absences", rename = "maxAbsences")]
    pub max_absences: i32,
}

fn default_hours_per_day() -> i32 {
    6
}

fn default_avatar_color() -> String {
    "#6200A9".to_string()
}

fn default_max_absences() -> i32 {
    50
}

impl Default for UserSettings {
    fn default() -> Self {
        Self {
            setup_complete: false,
            school_days: DEFAULT_SCHOOL_DAYS.iter().map(|s| s.to_string()).collect(),
            hours_per_day: 6,
            locked: false,
            theme: default_theme(),
            avatar_color: default_avatar_color(),
            hidden_hours: Vec::new(),
            bell_schedule: BellScheduleConfig::default(),
            max_absences: 50,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct Slot {
    #[serde(default)]
    pub day: String,
    #[serde(default)]
    pub hour: i32,
    #[serde(default)]
    pub subject: String,
    #[serde(default = "default_slot_color")]
    pub color: String,
    #[serde(default = "default_slot_type")]
    pub slot_type: String,
    #[serde(default)]
    pub room: String,
}

fn default_slot_color() -> String {
    "#DCE1FF".to_string()
}

fn default_slot_type() -> String {
    "subject".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct Attachment {
    pub id: i64,
    #[serde(default)]
    pub note_id: i64,
    #[serde(default)]
    pub filename: String,
    #[serde(default)]
    pub mime_type: String,
    #[serde(default)]
    pub size_bytes: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct NoteItem {
    #[serde(default)]
    pub id: i64,
    #[serde(default)]
    pub day: String,
    #[serde(default)]
    pub hour: i32,
    #[serde(default)]
    pub content: String,
    #[serde(default)]
    pub note_date: Option<String>,
    #[serde(default = "default_note_kind")]
    pub kind: String,
    #[serde(default)]
    pub done: bool,
    #[serde(default)]
    pub subject: Option<String>,
}

fn default_note_kind() -> String {
    "note".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct Substitution {
    #[serde(default)]
    pub id: i64,
    #[serde(default)]
    pub day: String,
    #[serde(default)]
    pub hour: i32,
    #[serde(default)]
    pub hour_to: Option<i32>,
    #[serde(default)]
    pub substitute: String,
    #[serde(default)]
    pub sub_date: String,
    #[serde(default)]
    pub note: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct Vacation {
    #[serde(default)]
    pub id: i64,
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub start_date: String,
    #[serde(default)]
    pub end_date: String,
    #[serde(default = "default_vacation_color")]
    pub color: String,
}

fn default_vacation_color() -> String {
    "#EADDFF".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct Material {
    #[serde(default)]
    pub id: i64,
    #[serde(default)]
    pub subject: String,
    #[serde(default)]
    pub item: String,
    #[serde(default)]
    pub day: Option<String>,
    #[serde(default)]
    pub hour: Option<i32>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct PackedItem {
    #[serde(default)]
    pub material_id: i64,
    #[serde(default)]
    pub pack_date: String,
    #[serde(default)]
    pub packed: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct Grade {
    #[serde(default)]
    pub id: i64,
    #[serde(default)]
    pub subject: String,
    #[serde(default)]
    pub value: f64,
    #[serde(default = "default_weight")]
    pub weight: f64,
    #[serde(default = "default_grade_kind")]
    pub kind: String,
    #[serde(default)]
    pub grade_date: String,
    #[serde(default = "default_period")]
    pub period: i32,
    #[serde(default)]
    pub note: String,
}

fn default_weight() -> f64 {
    1.0
}

fn default_grade_kind() -> String {
    "scritto".to_string()
}

fn default_period() -> i32 {
    1
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct Absence {
    #[serde(default)]
    pub id: i64,
    #[serde(default = "default_absence_kind")]
    pub kind: String,
    #[serde(default)]
    pub absence_date: String,
    #[serde(default = "default_period")]
    pub hours: i32,
    #[serde(default)]
    pub subject: String,
    #[serde(default)]
    pub justified: bool,
    #[serde(default)]
    pub note: String,
}

fn default_absence_kind() -> String {
    "absence".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct TimetableBundle {
    #[serde(default)]
    pub settings: UserSettings,
    #[serde(default)]
    pub slots: Vec<Slot>,
    #[serde(default)]
    pub notes: Vec<NoteItem>,
    #[serde(default)]
    pub attachments: Vec<Attachment>,
    #[serde(default)]
    pub substitutions: Vec<Substitution>,
    #[serde(default)]
    pub vacations: Vec<Vacation>,
    #[serde(default)]
    pub materials: Vec<Material>,
    #[serde(default, rename = "packedItems")]
    pub packed_items: Vec<PackedItem>,
    #[serde(default)]
    pub grades: Vec<Grade>,
    #[serde(default)]
    pub absences: Vec<Absence>,
    #[serde(default, rename = "shareToken")]
    pub share_token: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct AuthResponse {
    pub token: String,
    pub username: String,
    #[serde(default, rename = "setupComplete")]
    pub setup_complete: bool,
    #[serde(default, rename = "timetableData")]
    pub timetable_data: Option<TimetableBundle>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct AiMessage {
    pub role: String,
    pub text: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct AiChatResponse {
    #[serde(default)]
    pub reply: String,
    #[serde(default)]
    pub actions: Vec<String>,
    #[serde(default)]
    pub mutated: bool,
    #[serde(default, rename = "timetableData")]
    pub timetable_data: Option<TimetableBundle>,
    #[serde(default, rename = "undoSnapshot")]
    pub undo_snapshot: Option<serde_json::Value>,
}

pub fn parse_hex_color(hex: &str) -> (u8, u8, u8) {
    let clean = hex.trim().trim_start_matches('#');
    if clean.len() == 6 {
        let r = u8::from_str_radix(&clean[0..2], 16).unwrap_or(220);
        let g = u8::from_str_radix(&clean[2..4], 16).unwrap_or(225);
        let b = u8::from_str_radix(&clean[4..6], 16).unwrap_or(255);
        (r, g, b)
    } else {
        (220, 225, 255)
    }
}

/// WCAG relative luminance check matching `frontend/src/constants/colors.js`.
pub fn is_light_color(hex: &str) -> bool {
    let (r, g, b) = parse_hex_color(hex);
    let lin = |c: u8| {
        let v = c as f64 / 255.0;
        if v <= 0.03928 {
            v / 12.92
        } else {
            ((v + 0.055) / 1.055).powf(2.4)
        }
    };
    let lum = 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
    lum > 0.5
}

pub fn format_file_size(bytes: i64) -> String {
    if bytes < 1024 {
        format!("{} B", bytes)
    } else if bytes < 1024 * 1024 {
        format!("{:.1} KB", bytes as f64 / 1024.0)
    } else {
        format!("{:.1} MB", bytes as f64 / (1024.0 * 1024.0))
    }
}
