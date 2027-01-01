use crate::core::models::{AiChatResponse, AiMessage, AuthResponse, TimetableBundle};
use reqwest::{Client, Method, RequestBuilder};
use serde_json::{json, Value};
use std::time::Duration;

#[derive(Clone)]
pub struct ApiClient {
    http: Client,
    base_url: String,
    token: Option<String>,
}

pub fn normalize_api_url(raw: &str) -> String {
    let trimmed = raw.trim().trim_end_matches('/');
    let without_api = trimmed.strip_suffix("/api").unwrap_or(trimmed);
    format!("{}/api", without_api.trim_end_matches('/'))
}

impl ApiClient {
    pub fn new(raw_url: &str, token: Option<String>) -> Self {
        let http = Client::builder()
            .timeout(Duration::from_secs(30))
            .connect_timeout(Duration::from_secs(12))
            .gzip(true)
            .build()
            .unwrap_or_else(|_| Client::new());

        Self {
            http,
            base_url: normalize_api_url(raw_url),
            token,
        }
    }

    pub fn set_base_url(&mut self, raw_url: &str) {
        self.base_url = normalize_api_url(raw_url);
    }

    pub fn set_token(&mut self, token: Option<String>) {
        self.token = token;
    }

    fn req(&self, method: Method, path: &str) -> RequestBuilder {
        let url = format!("{}{}", self.base_url, path);
        let mut rb = self.http.request(method, url);
        if let Some(ref t) = self.token {
            rb = rb.bearer_auth(t);
        }
        rb
    }

    async fn send_json<T: serde::de::DeserializeOwned>(&self, rb: RequestBuilder) -> Result<T, String> {
        let resp = rb
            .send()
            .await
            .map_err(|e| format!("Connessione fallita: {}", e))?;
        let status = resp.status();
        let text = resp
            .text()
            .await
            .map_err(|e| format!("Errore lettura risposta: {}", e))?;

        if !status.is_success() {
            if let Ok(v) = serde_json::from_str::<Value>(&text) {
                if let Some(msg) = v.get("error").and_then(|e| e.as_str()) {
                    return Err(msg.to_string());
                }
            }
            return Err(format!("Errore server ({})", status.as_u16()));
        }
        serde_json::from_str::<T>(&text)
            .map_err(|e| format!("Formato risposta non valido: {}", e))
    }

    async fn send_ok(&self, rb: RequestBuilder) -> Result<(), String> {
        let _: Value = self.send_json(rb).await?;
        Ok(())
    }

    pub async fn health(&self) -> Result<(), String> {
        self.send_ok(self.req(Method::GET, "/health")).await
    }

    pub async fn login(&self, email: &str, password: &str) -> Result<AuthResponse, String> {
        let rb = self
            .req(Method::POST, "/auth/login")
            .json(&json!({ "email": email, "password": password }));
        self.send_json(rb).await
    }

    pub async fn register(
        &self,
        username: &str,
        email: &str,
        password: &str,
    ) -> Result<AuthResponse, String> {
        let rb = self
            .req(Method::POST, "/auth/register")
            .json(&json!({ "username": username, "email": email, "password": password }));
        self.send_json(rb).await
    }

    pub async fn fetch_all(&self) -> Result<TimetableBundle, String> {
        self.send_json(self.req(Method::GET, "/timetable/all")).await
    }

    pub async fn save_settings(&self, school_days: &[String], hours_per_day: i32) -> Result<(), String> {
        let rb = self
            .req(Method::POST, "/timetable/settings")
            .json(&json!({ "schoolDays": school_days, "hoursPerDay": hours_per_day }));
        self.send_ok(rb).await
    }

    pub async fn save_theme(&self, theme: &str) -> Result<(), String> {
        let rb = self
            .req(Method::POST, "/timetable/settings/theme")
            .json(&json!({ "theme": theme }));
        self.send_ok(rb).await
    }

    pub async fn save_slot(
        &self,
        day: &str,
        hour: i32,
        subject: &str,
        color: &str,
        slot_type: &str,
        room: &str,
    ) -> Result<(), String> {
        let rb = self.req(Method::POST, "/timetable/slots").json(&json!({
            "day": day,
            "hour": hour,
            "subject": subject,
            "color": color,
            "slot_type": slot_type,
            "room": room,
        }));
        self.send_ok(rb).await
    }

    pub async fn delete_slot(&self, day: &str, hour: i32) -> Result<(), String> {
        let rb = self
            .req(Method::DELETE, "/timetable/slots")
            .json(&json!({ "day": day, "hour": hour }));
        self.send_ok(rb).await
    }

    pub async fn create_note(
        &self,
        day: &str,
        hour: i32,
        content: &str,
        note_date: Option<&str>,
        kind: &str,
        subject: Option<&str>,
    ) -> Result<i64, String> {
        let rb = self.req(Method::POST, "/timetable/notes").json(&json!({
            "day": day,
            "hour": hour,
            "content": content,
            "note_date": note_date,
            "kind": kind,
            "subject": subject,
        }));
        let val: Value = self.send_json(rb).await?;
        Ok(val.get("id").and_then(|v| v.as_i64()).unwrap_or(0))
    }

    pub async fn update_note(
        &self,
        id: i64,
        day: &str,
        hour: i32,
        content: &str,
        note_date: Option<&str>,
        kind: &str,
        subject: Option<&str>,
    ) -> Result<(), String> {
        let rb = self
            .req(Method::PUT, &format!("/timetable/notes/{}", id))
            .json(&json!({
                "day": day,
                "hour": hour,
                "content": content,
                "note_date": note_date,
                "kind": kind,
                "subject": subject,
            }));
        self.send_ok(rb).await
    }

    pub async fn toggle_note_done(&self, id: i64, done: bool) -> Result<(), String> {
        let rb = self
            .req(Method::PATCH, &format!("/timetable/notes/{}/done", id))
            .json(&json!({ "done": done }));
        self.send_ok(rb).await
    }

    pub async fn delete_note(&self, id: i64) -> Result<(), String> {
        let rb = self.req(Method::DELETE, &format!("/timetable/notes/{}", id));
        self.send_ok(rb).await
    }

    pub async fn create_material(
        &self,
        subject: &str,
        item: &str,
        day: Option<&str>,
        hour: Option<i32>,
    ) -> Result<(), String> {
        let rb = self.req(Method::POST, "/timetable/materials").json(&json!({
            "subject": subject,
            "item": item,
            "day": day,
            "hour": hour,
        }));
        self.send_ok(rb).await
    }

    pub async fn delete_material(&self, id: i64) -> Result<(), String> {
        let rb = self.req(Method::DELETE, &format!("/timetable/materials/{}", id));
        self.send_ok(rb).await
    }

    pub async fn set_material_packed(
        &self,
        material_id: i64,
        pack_date: &str,
        packed: bool,
    ) -> Result<(), String> {
        let rb = self
            .req(Method::POST, "/timetable/materials/pack")
            .json(&json!({
                "materialId": material_id,
                "packDate": pack_date,
                "packed": packed,
            }));
        self.send_ok(rb).await
    }

    pub async fn create_grade(
        &self,
        subject: &str,
        value: f64,
        weight: f64,
        kind: &str,
        grade_date: &str,
        period: i32,
        note: &str,
    ) -> Result<(), String> {
        let rb = self.req(Method::POST, "/timetable/grades").json(&json!({
            "subject": subject,
            "value": value,
            "weight": weight,
            "kind": kind,
            "grade_date": grade_date,
            "period": period,
            "note": note,
        }));
        self.send_ok(rb).await
    }

    pub async fn delete_grade(&self, id: i64) -> Result<(), String> {
        let rb = self.req(Method::DELETE, &format!("/timetable/grades/{}", id));
        self.send_ok(rb).await
    }

    pub async fn create_absence(
        &self,
        kind: &str,
        absence_date: &str,
        hours: i32,
        subject: &str,
        justified: bool,
        note: &str,
    ) -> Result<(), String> {
        let rb = self.req(Method::POST, "/timetable/absences").json(&json!({
            "kind": kind,
            "absence_date": absence_date,
            "hours": hours,
            "subject": subject,
            "justified": justified,
            "note": note,
        }));
        self.send_ok(rb).await
    }

    pub async fn update_absence(
        &self,
        id: i64,
        kind: &str,
        absence_date: &str,
        hours: i32,
        subject: &str,
        justified: bool,
        note: &str,
    ) -> Result<(), String> {
        let rb = self
            .req(Method::PUT, &format!("/timetable/absences/{}", id))
            .json(&json!({
                "kind": kind,
                "absence_date": absence_date,
                "hours": hours,
                "subject": subject,
                "justified": justified,
                "note": note,
            }));
        self.send_ok(rb).await
    }

    pub async fn delete_absence(&self, id: i64) -> Result<(), String> {
        let rb = self.req(Method::DELETE, &format!("/timetable/absences/{}", id));
        self.send_ok(rb).await
    }

    pub async fn ai_chat(
        &self,
        message: &str,
        history: &[AiMessage],
    ) -> Result<AiChatResponse, String> {
        let rb = self.req(Method::POST, "/ai/chat").json(&json!({
            "message": message,
            "history": history,
        }));
        self.send_json(rb).await
    }

    pub async fn ai_undo(&self, snapshot: Value) -> Result<TimetableBundle, String> {
        let rb = self
            .req(Method::POST, "/ai/undo")
            .json(&json!({ "snapshot": snapshot }));
        let val: Value = self.send_json(rb).await?;
        let bundle_val = val
            .get("timetableData")
            .cloned()
            .ok_or_else(|| "Bundle mancante nella risposta di ripristino".to_string())?;
        serde_json::from_value(bundle_val).map_err(|e| e.to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normalizes_api_base_url() {
        assert_eq!(
            normalize_api_url("https://worker.example.workers.dev/"),
            "https://worker.example.workers.dev/api"
        );
        assert_eq!(
            normalize_api_url("https://worker.example.workers.dev/api/"),
            "https://worker.example.workers.dev/api"
        );
    }
}
