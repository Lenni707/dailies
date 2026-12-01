use axum::{
    extract::State,
    http::{HeaderMap, StatusCode},
    response::IntoResponse,
    Json,
};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use std::collections::{BTreeMap, HashSet};
use std::sync::Arc;

use crate::auth::{authenticate, json_error};
use crate::AppState;

#[derive(Serialize)]
pub struct SyncResponse {
    pub progress: String,
    pub games: String,
    pub scores: String,
    pub version: i64,
    pub updated_at: i64,
}

#[derive(Deserialize)]
pub struct SyncPayload {
    #[serde(default)]
    pub progress: Option<String>,
    #[serde(default)]
    pub games: Option<String>,
    #[serde(default)]
    pub scores: Option<String>,
    #[serde(default)]
    pub merge: bool,
}

/* ---------- progress v2 codec & merge ---------- */

pub fn decode_progress(s: &str) -> BTreeMap<i64, u32> {
    let mut out = BTreeMap::new();
    let parts: Vec<&str> = s.split('.').collect();
    if parts.len() < 4 || parts[0] != "2" || parts[3].is_empty() {
        return out;
    }
    let Ok(start) = i64::from_str_radix(parts[1], 36) else {
        return out;
    };
    let Ok(w) = parts[2].parse::<usize>() else {
        return out;
    };
    if w == 0 || w > 8 {
        return out;
    }
    let body = parts[3];
    let bytes = body.as_bytes();
    let mut i = 0usize;
    while i * w < bytes.len() {
        let end = ((i + 1) * w).min(bytes.len());
        if let Ok(chunk) = std::str::from_utf8(&bytes[i * w..end]) {
            if let Ok(m) = u32::from_str_radix(chunk, 32) {
                if m != 0 {
                    out.insert(start + i as i64, m);
                }
            }
        }
        i += 1;
    }
    out
}

pub fn encode_progress(days: &BTreeMap<i64, u32>) -> String {
    let non_zero: Vec<(i64, u32)> = days.iter().filter(|(_, &m)| m != 0).map(|(&d, &m)| (d, m)).collect();
    if non_zero.is_empty() {
        return String::new();
    }
    let start = non_zero.first().unwrap().0;
    let end = non_zero.last().unwrap().0;
    // Safety guard against absurd day spans (> 20 years)
    let start = start.max(end - 7300);
    let max_mask = non_zero.iter().map(|(_, m)| *m).max().unwrap_or(1);
    let bits = 32 - max_mask.leading_zeros();
    let w = ((bits + 4) / 5).max(1) as usize;

    let mut body = String::with_capacity(((end - start + 1) as usize) * w);
    for d in start..=end {
        let m = days.get(&d).copied().unwrap_or(0);
        let mut s = to_base32(m);
        while s.len() < w {
            s.insert(0, '0');
        }
        body.push_str(&s);
    }
    format!("2.{}.{}.{}", to_base36(start), w, body)
}

fn to_base32(mut n: u32) -> String {
    const DIGITS: &[u8] = b"0123456789abcdefghijklmnopqrstuv";
    if n == 0 {
        return "0".to_string();
    }
    let mut chars = Vec::new();
    while n > 0 {
        chars.push(DIGITS[(n % 32) as usize] as char);
        n /= 32;
    }
    chars.into_iter().rev().collect()
}

fn to_base36(mut n: i64) -> String {
    const DIGITS: &[u8] = b"0123456789abcdefghijklmnopqrstuvwxyz";
    if n == 0 {
        return "0".to_string();
    }
    let neg = n < 0;
    if neg {
        n = -n;
    }
    let mut chars = Vec::new();
    while n > 0 {
        chars.push(DIGITS[(n % 36) as usize] as char);
        n /= 36;
    }
    if neg {
        chars.push('-');
    }
    chars.into_iter().rev().collect()
}

pub fn merge_progress(base: &str, incoming: &str) -> String {
    let mut days = decode_progress(base);
    for (d, m) in decode_progress(incoming) {
        *days.entry(d).or_insert(0) |= m;
    }
    encode_progress(&days)
}

/* ---------- scores & games JSON merge ---------- */

pub fn merge_scores_json(base: &str, incoming: &str) -> String {
    let mut base_map = serde_json::from_str::<Value>(base)
        .ok()
        .and_then(|v| v.as_object().cloned())
        .unwrap_or_default();
    let inc_map = serde_json::from_str::<Value>(incoming)
        .ok()
        .and_then(|v| v.as_object().cloned())
        .unwrap_or_default();

    for (k, v) in inc_map {
        if k == "wordle" {
            let base_w = base_map
                .entry("wordle".to_string())
                .or_insert_with(|| Value::Object(Map::new()));
            if let (Some(bw), Some(iw)) = (base_w.as_object_mut(), v.as_object()) {
                for (day_k, day_v) in iw {
                    let base_day = bw
                        .entry(day_k.clone())
                        .or_insert_with(|| Value::Object(Map::new()));
                    if let (Some(bd), Some(id)) = (base_day.as_object_mut(), day_v.as_object()) {
                        for (bit_k, board) in id {
                            bd.insert(bit_k.clone(), board.clone());
                        }
                    }
                }
            }
        } else if let Some(inc_day) = v.as_object() {
            let base_day = base_map
                .entry(k)
                .or_insert_with(|| Value::Object(Map::new()));
            if let Some(bd) = base_day.as_object_mut() {
                for (bit_k, score_val) in inc_day {
                    if let Some(s) = score_val.as_str() {
                        if !s.trim().is_empty() {
                            bd.insert(bit_k.clone(), Value::String(s.to_string()));
                        }
                    }
                }
            }
        }
    }

    if base_map.is_empty() {
        String::new()
    } else {
        serde_json::to_string(&Value::Object(base_map)).unwrap_or_default()
    }
}

pub fn merge_games_json(base: &str, incoming: &str) -> String {
    if base.trim().is_empty() {
        return incoming.to_string();
    }
    if incoming.trim().is_empty() {
        return base.to_string();
    }
    let Ok(base_v) = serde_json::from_str::<Value>(base) else {
        return incoming.to_string();
    };
    let Ok(inc_v) = serde_json::from_str::<Value>(incoming) else {
        return base.to_string();
    };

    let Some(base_games) = base_v.get("games").and_then(|g| g.as_array()) else {
        return incoming.to_string();
    };
    let Some(inc_games) = inc_v.get("games").and_then(|g| g.as_array()) else {
        return base.to_string();
    };

    let mut seen_bits: HashSet<i64> = HashSet::new();
    let mut merged: Vec<Value> = Vec::new();
    for g in base_games {
        if let Some(bit) = g.get("bit").and_then(|b| b.as_i64()) {
            seen_bits.insert(bit);
        }
        merged.push(g.clone());
    }
    for g in inc_games {
        if let Some(bit) = g.get("bit").and_then(|b| b.as_i64()) {
            if seen_bits.insert(bit) {
                merged.push(g.clone());
            }
        }
    }

    let base_next = base_v.get("next").and_then(|n| n.as_i64()).unwrap_or(merged.len() as i64);
    let inc_next = inc_v.get("next").and_then(|n| n.as_i64()).unwrap_or(merged.len() as i64);
    let max_bit_plus_one = seen_bits.iter().copied().max().map(|m| m + 1).unwrap_or(0);
    let next = base_next.max(inc_next).max(max_bit_plus_one);

    serde_json::json!({
        "next": next,
        "games": merged
    })
    .to_string()
}

/* ---------- HTTP handlers ---------- */

pub async fn get_sync(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
) -> axum::response::Response {
    let Some(user) = authenticate(&state, &headers) else {
        return json_error(StatusCode::UNAUTHORIZED, "Sign in required.");
    };
    match state.db.get_user_state(user.id) {
        Ok(row) => Json(SyncResponse {
            progress: row.progress,
            games: row.games_json,
            scores: row.scores_json,
            version: row.version,
            updated_at: row.updated_at,
        })
        .into_response(),
        Err(e) => {
            tracing::error!("get_user_state error: {e}");
            json_error(StatusCode::INTERNAL_SERVER_ERROR, "Database error.")
        }
    }
}

pub async fn put_sync(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
    Json(payload): Json<SyncPayload>,
) -> axum::response::Response {
    let Some(user) = authenticate(&state, &headers) else {
        return json_error(StatusCode::UNAUTHORIZED, "Sign in required.");
    };

    let current = match state.db.get_user_state(user.id) {
        Ok(r) => r,
        Err(e) => {
            tracing::error!("get_user_state error: {e}");
            return json_error(StatusCode::INTERNAL_SERVER_ERROR, "Database error.");
        }
    };

    let next_progress = match payload.progress {
        Some(ref p) if payload.merge => merge_progress(&current.progress, p),
        Some(p) => p,
        None => current.progress,
    };

    let next_games = match payload.games {
        Some(ref g) if payload.merge => merge_games_json(&current.games_json, g),
        Some(g) => g,
        None => current.games_json,
    };

    let next_scores = match payload.scores {
        Some(ref s) if payload.merge => merge_scores_json(&current.scores_json, s),
        Some(s) => s,
        None => current.scores_json,
    };

    match state
        .db
        .save_user_state(user.id, &next_progress, &next_games, &next_scores)
    {
        Ok(saved) => Json(SyncResponse {
            progress: saved.progress,
            games: saved.games_json,
            scores: saved.scores_json,
            version: saved.version,
            updated_at: saved.updated_at,
        })
        .into_response(),
        Err(e) => {
            tracing::error!("save_user_state error: {e}");
            json_error(StatusCode::INTERNAL_SERVER_ERROR, "Database error.")
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn roundtrip_and_merge_progress() {
        let mut a = BTreeMap::new();
        a.insert(20000, 0b00101);
        a.insert(20002, 0b00010);
        let sa = encode_progress(&a);

        let mut b = BTreeMap::new();
        b.insert(20000, 0b01001);
        b.insert(20001, 0b10000);
        let sb = encode_progress(&b);

        let merged = merge_progress(&sa, &sb);
        let decoded = decode_progress(&merged);
        assert_eq!(decoded.get(&20000), Some(&0b01101));
        assert_eq!(decoded.get(&20001), Some(&0b10000));
        assert_eq!(decoded.get(&20002), Some(&0b00010));
    }

    #[test]
    fn merge_scores_preserves_both() {
        let s1 = r#"{"20000":{"0":"3/6"},"wordle":{"20000":{"0":["GGGGG"]}}}"#;
        let s2 = r#"{"20000":{"1":"920"},"20001":{"0":"4/6"}}"#;
        let out = merge_scores_json(s1, s2);
        let v: Value = serde_json::from_str(&out).unwrap();
        assert_eq!(v["20000"]["0"], "3/6");
        assert_eq!(v["20000"]["1"], "920");
        assert_eq!(v["20001"]["0"], "4/6");
        assert_eq!(v["wordle"]["20000"]["0"][0], "GGGGG");
    }
}
