use axum::{
    extract::{Path, Query, State},
    http::{HeaderMap, StatusCode},
    response::IntoResponse,
    Json,
};
use rand::Rng;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::BTreeMap;
use std::sync::Arc;

use crate::auth::{authenticate, json_error};
use crate::db::{GroupMemberRow, GroupRow};
use crate::sync::decode_progress;
use crate::AppState;

const INVITE_ALPHABET: &[u8] = b"ABCDEFGHJKMNPQRSTUVWXYZ23456789";

#[derive(Serialize)]
pub struct MemberSummary {
    pub id: i64,
    pub username: String,
}

#[derive(Serialize)]
pub struct GroupSummary {
    pub id: i64,
    pub name: String,
    pub invite_code: String,
    pub is_owner: bool,
    pub member_count: usize,
    pub members: Vec<MemberSummary>,
    pub created_at: i64,
}

#[derive(Serialize)]
pub struct GroupListResponse {
    pub groups: Vec<GroupSummary>,
}

#[derive(Serialize)]
pub struct GroupSingleResponse {
    pub group: GroupSummary,
}

#[derive(Deserialize)]
pub struct CreateGroupPayload {
    pub name: String,
}

#[derive(Deserialize)]
pub struct JoinGroupPayload {
    pub invite_code: String,
}

#[derive(Deserialize)]
pub struct ScoresQuery {
    pub day: Option<i64>,
}

#[derive(Serialize)]
pub struct MemberGameScore {
    pub name: String,
    pub host: String,
    pub url: String,
    pub played: bool,
    pub score: Option<String>,
    pub board: Option<Vec<String>>,
    pub streak: u32,
}

#[derive(Serialize)]
pub struct MemberDayScores {
    pub id: i64,
    pub username: String,
    pub is_me: bool,
    pub played_count: usize,
    pub total_games: usize,
    pub games: Vec<MemberGameScore>,
}

#[derive(Serialize)]
pub struct GroupScoresResponse {
    pub group: GroupSummary,
    pub day: i64,
    pub members: Vec<MemberDayScores>,
}

fn generate_invite_code() -> String {
    let mut rng = rand::thread_rng();
    (0..6)
        .map(|_| {
            let idx = rng.gen_range(0..INVITE_ALPHABET.len());
            INVITE_ALPHABET[idx] as char
        })
        .collect()
}

fn normalize_invite_code(raw: &str) -> String {
    raw.chars()
        .filter(|c| c.is_ascii_alphanumeric())
        .map(|c| c.to_ascii_uppercase())
        .collect()
}

fn build_group_summary(g: GroupRow, members: Vec<GroupMemberRow>, viewer_id: i64) -> GroupSummary {
    let member_count = members.len();
    GroupSummary {
        id: g.id,
        name: g.name,
        invite_code: g.invite_code,
        is_owner: g.created_by == viewer_id,
        member_count,
        members: members
            .into_iter()
            .map(|m| MemberSummary {
                id: m.user_id,
                username: m.username,
            })
            .collect(),
        created_at: g.created_at,
    }
}

fn default_games() -> Vec<(u32, String, String)> {
    vec![
        (0, "Wordle".into(), "https://www.nytimes.com/games/wordle/index.html".into()),
        (1, "Krillion".into(), "https://krillion.io".into()),
        (2, "Farflung".into(), "https://farflung.game".into()),
        (3, "Plain".into(), "https://playplain.app".into()),
        (4, "Chartered".into(), "https://playchartered.com".into()),
    ]
}

fn parse_member_games(games_json: &str) -> Vec<(u32, String, String)> {
    if games_json.trim().is_empty() {
        return default_games();
    }
    let Ok(v) = serde_json::from_str::<Value>(games_json) else {
        return default_games();
    };
    let Some(arr) = v.get("games").and_then(|g| g.as_array()) else {
        return default_games();
    };
    let mut out = Vec::with_capacity(arr.len());
    for g in arr {
        let Some(bit) = g.get("bit").and_then(|b| b.as_u64()) else {
            continue;
        };
        if bit > 30 {
            continue;
        }
        let name = g
            .get("name")
            .and_then(|n| n.as_str())
            .unwrap_or("Game")
            .trim()
            .to_string();
        let url = g
            .get("url")
            .and_then(|u| u.as_str())
            .unwrap_or("")
            .trim()
            .to_string();
        out.push((bit as u32, name, url));
    }
    out
}

fn host_of(url: &str) -> String {
    let trimmed = url.trim();
    let without_scheme = trimmed
        .strip_prefix("https://")
        .or_else(|| trimmed.strip_prefix("http://"))
        .unwrap_or(trimmed);
    let host_port = without_scheme.split('/').next().unwrap_or("");
    let host = host_port.split(':').next().unwrap_or("");
    host.strip_prefix("www.").unwrap_or(host).to_lowercase()
}

fn compute_streak(days: &BTreeMap<i64, u32>, bit: u32, day: i64) -> u32 {
    let mask = 1u32 << bit;
    let mut d = day;
    if (days.get(&d).copied().unwrap_or(0) & mask) == 0 {
        d -= 1;
    }
    let mut n = 0u32;
    while (days.get(&d).copied().unwrap_or(0) & mask) != 0 {
        n += 1;
        d -= 1;
    }
    n
}

fn current_utc_day() -> i64 {
    crate::db::now_unix() / 86_400
}

/* ---------- HTTP handlers ---------- */

pub async fn list_groups(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
) -> axum::response::Response {
    let Some(user) = authenticate(&state, &headers) else {
        return json_error(StatusCode::UNAUTHORIZED, "Sign in required.");
    };
    match state.db.list_user_groups(user.id) {
        Ok(rows) => {
            let groups = rows
                .into_iter()
                .map(|(g, members)| build_group_summary(g, members, user.id))
                .collect();
            Json(GroupListResponse { groups }).into_response()
        }
        Err(e) => {
            tracing::error!("list_user_groups error: {e}");
            json_error(StatusCode::INTERNAL_SERVER_ERROR, "Database error.")
        }
    }
}

pub async fn create_group(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
    Json(payload): Json<CreateGroupPayload>,
) -> axum::response::Response {
    let Some(user) = authenticate(&state, &headers) else {
        return json_error(StatusCode::UNAUTHORIZED, "Sign in required.");
    };
    let name = payload.name.trim();
    if name.is_empty() || name.chars().count() > 40 {
        return json_error(StatusCode::BAD_REQUEST, "Group name must be 1–40 characters.");
    }

    for _ in 0..8 {
        let code = generate_invite_code();
        match state.db.create_group(name, &code, user.id) {
            Ok(Some(group)) => {
                let members = state.db.list_group_members(group.id).unwrap_or_default();
                return (
                    StatusCode::CREATED,
                    Json(GroupSingleResponse {
                        group: build_group_summary(group, members, user.id),
                    }),
                )
                    .into_response();
            }
            Ok(None) => continue,
            Err(e) => {
                tracing::error!("create_group error: {e}");
                return json_error(StatusCode::INTERNAL_SERVER_ERROR, "Database error.");
            }
        }
    }
    json_error(StatusCode::INTERNAL_SERVER_ERROR, "Could not generate invite code.")
}

pub async fn join_group(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
    Json(payload): Json<JoinGroupPayload>,
) -> axum::response::Response {
    let Some(user) = authenticate(&state, &headers) else {
        return json_error(StatusCode::UNAUTHORIZED, "Sign in required.");
    };
    let code = normalize_invite_code(&payload.invite_code);
    if code.len() < 4 || code.len() > 16 {
        return json_error(StatusCode::BAD_REQUEST, "Enter a valid invite code.");
    }
    let group = match state.db.find_group_by_invite(&code) {
        Ok(Some(g)) => g,
        Ok(None) => return json_error(StatusCode::NOT_FOUND, "No group found for that invite code."),
        Err(e) => {
            tracing::error!("find_group_by_invite error: {e}");
            return json_error(StatusCode::INTERNAL_SERVER_ERROR, "Database error.");
        }
    };
    if let Err(e) = state.db.join_group(group.id, user.id) {
        tracing::error!("join_group error: {e}");
        return json_error(StatusCode::INTERNAL_SERVER_ERROR, "Database error.");
    }
    let members = state.db.list_group_members(group.id).unwrap_or_default();
    Json(GroupSingleResponse {
        group: build_group_summary(group, members, user.id),
    })
    .into_response()
}

pub async fn leave_group(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
    Path(group_id): Path<i64>,
) -> axum::response::Response {
    let Some(user) = authenticate(&state, &headers) else {
        return json_error(StatusCode::UNAUTHORIZED, "Sign in required.");
    };
    match state.db.leave_group(group_id, user.id) {
        Ok(true) => Json(serde_json::json!({ "ok": true })).into_response(),
        Ok(false) => json_error(StatusCode::NOT_FOUND, "You are not in this group."),
        Err(e) => {
            tracing::error!("leave_group error: {e}");
            json_error(StatusCode::INTERNAL_SERVER_ERROR, "Database error.")
        }
    }
}

pub async fn delete_group(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
    Path(group_id): Path<i64>,
) -> axum::response::Response {
    let Some(user) = authenticate(&state, &headers) else {
        return json_error(StatusCode::UNAUTHORIZED, "Sign in required.");
    };
    match state.db.delete_group(group_id, user.id) {
        Ok(true) => Json(serde_json::json!({ "ok": true })).into_response(),
        Ok(false) => json_error(StatusCode::FORBIDDEN, "Only the group creator can delete this group."),
        Err(e) => {
            tracing::error!("delete_group error: {e}");
            json_error(StatusCode::INTERNAL_SERVER_ERROR, "Database error.")
        }
    }
}

pub async fn get_group_scores(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
    Path(group_id): Path<i64>,
    Query(query): Query<ScoresQuery>,
) -> axum::response::Response {
    let Some(user) = authenticate(&state, &headers) else {
        return json_error(StatusCode::UNAUTHORIZED, "Sign in required.");
    };
    let group = match state.db.get_group_for_member(group_id, user.id) {
        Ok(Some(g)) => g,
        Ok(None) => return json_error(StatusCode::NOT_FOUND, "Group not found."),
        Err(e) => {
            tracing::error!("get_group_for_member error: {e}");
            return json_error(StatusCode::INTERNAL_SERVER_ERROR, "Database error.");
        }
    };

    let day = query.day.unwrap_or_else(current_utc_day);
    let day_key = day.to_string();

    let member_rows = match state.db.list_group_members(group.id) {
        Ok(r) => r,
        Err(e) => {
            tracing::error!("list_group_members error: {e}");
            return json_error(StatusCode::INTERNAL_SERVER_ERROR, "Database error.");
        }
    };
    let states = match state.db.list_group_member_states(group.id) {
        Ok(r) => r,
        Err(e) => {
            tracing::error!("list_group_member_states error: {e}");
            return json_error(StatusCode::INTERNAL_SERVER_ERROR, "Database error.");
        }
    };

    let members = states
        .into_iter()
        .map(|m| {
            let games_list = parse_member_games(&m.games_json);
            let days_map = decode_progress(&m.progress);
            let day_mask = days_map.get(&day).copied().unwrap_or(0);

            let scores_root = serde_json::from_str::<Value>(&m.scores_json).ok();
            let day_scores = scores_root
                .as_ref()
                .and_then(|r| r.get(&day_key))
                .and_then(|v| v.as_object());
            let day_boards = scores_root
                .as_ref()
                .and_then(|r| r.get("wordle"))
                .and_then(|w| w.get(&day_key))
                .and_then(|v| v.as_object());

            let mut played_count = 0usize;
            let games: Vec<MemberGameScore> = games_list
                .into_iter()
                .map(|(bit, name, url)| {
                    let bit_key = bit.to_string();
                    let score = day_scores
                        .and_then(|obj| obj.get(&bit_key))
                        .and_then(|v| v.as_str())
                        .map(|s| s.trim().to_string())
                        .filter(|s| !s.is_empty());
                    let played = ((day_mask & (1u32 << bit)) != 0) || score.is_some();
                    if played {
                        played_count += 1;
                    }
                    let board = day_boards
                        .and_then(|obj| obj.get(&bit_key))
                        .and_then(|v| v.as_array())
                        .map(|arr| {
                            arr.iter()
                                .filter_map(|row| row.as_str().map(String::from))
                                .collect::<Vec<_>>()
                        })
                        .filter(|rows| !rows.is_empty());
                    let streak = compute_streak(&days_map, bit, day);
                    let host = host_of(&url);
                    MemberGameScore {
                        name,
                        host,
                        url,
                        played,
                        score,
                        board,
                        streak,
                    }
                })
                .collect();

            let total_games = games.len();
            MemberDayScores {
                id: m.user_id,
                username: m.username,
                is_me: m.user_id == user.id,
                played_count,
                total_games,
                games,
            }
        })
        .collect();

    Json(GroupScoresResponse {
        group: build_group_summary(group, member_rows, user.id),
        day,
        members,
    })
    .into_response()
}

#[cfg(test)]
mod tests {
    use crate::db::Database;
    use crate::sync::encode_progress;
    use std::collections::BTreeMap;

    #[test]
    fn group_lifecycle_and_scores() {
        let db = Database::open(":memory:").unwrap();
        let alice = db.create_user("alice", "hash1").unwrap().unwrap();
        let bob = db.create_user("bob", "hash2").unwrap().unwrap();

        let grp = db.create_group("Morning Puzzles", "ABC234", alice.id).unwrap().unwrap();
        assert_eq!(grp.name, "Morning Puzzles");

        let found = db.find_group_by_invite("ABC234").unwrap().unwrap();
        assert_eq!(found.id, grp.id);

        db.join_group(grp.id, bob.id).unwrap();

        let alice_groups = db.list_user_groups(alice.id).unwrap();
        assert_eq!(alice_groups.len(), 1);
        assert_eq!(alice_groups[0].1.len(), 2);

        // Save progress + scores for alice and bob
        let mut a_days = BTreeMap::new();
        a_days.insert(20400, 0b100001); // bit 0 (Wordle) and bit 5 (Hardle)
        let a_games = r#"{"next":6,"games":[{"bit":0,"name":"Wordle","url":"https://www.nytimes.com/games/wordle/index.html"},{"bit":5,"name":"Hardle","url":"https://hardle.org"}]}"#;
        let a_scores = r#"{"20400":{"0":"3/6","5":"4/8"},"wordle":{"20400":{"5":["xxyxx","ggggg"]}}}"#;
        db.save_user_state(alice.id, &encode_progress(&a_days), a_games, a_scores).unwrap();

        let states = db.list_group_member_states(grp.id).unwrap();
        assert_eq!(states.len(), 2);
        assert_eq!(states[0].username, "alice");
        assert!(states[0].scores_json.contains("4/8"));

        // Leaving transfers ownership when creator leaves, then deletes when empty
        assert!(db.leave_group(grp.id, alice.id).unwrap());
        let bob_grp = db.get_group_for_member(grp.id, bob.id).unwrap().unwrap();
        assert_eq!(bob_grp.created_by, bob.id);

        assert!(db.leave_group(grp.id, bob.id).unwrap());
        assert!(db.find_group_by_invite("ABC234").unwrap().is_none());
    }
}
