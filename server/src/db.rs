use rusqlite::{params, Connection, OptionalExtension};
use std::path::Path;
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};

pub struct Database {
    conn: Mutex<Connection>,
}

#[derive(Debug, Clone)]
pub struct UserRow {
    pub id: i64,
    pub username: String,
    pub password_hash: String,
}

#[derive(Debug, Clone)]
pub struct SyncRow {
    pub progress: String,
    pub games_json: String,
    pub scores_json: String,
    pub version: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone)]
pub struct GroupRow {
    pub id: i64,
    pub name: String,
    pub invite_code: String,
    pub created_by: i64,
    pub created_at: i64,
}

#[derive(Debug, Clone)]
pub struct GroupMemberRow {
    pub user_id: i64,
    pub username: String,
    pub joined_at: i64,
}

#[derive(Debug, Clone)]
pub struct GroupMemberStateRow {
    pub user_id: i64,
    pub username: String,
    pub progress: String,
    pub games_json: String,
    pub scores_json: String,
}

pub fn now_unix() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs() as i64
}

impl Database {
    pub fn open(path: &str) -> Result<Self, rusqlite::Error> {
        if let Some(parent) = Path::new(path).parent() {
            if !parent.as_os_str().is_empty() {
                let _ = std::fs::create_dir_all(parent);
            }
        }
        let conn = Connection::open(path)?;
        conn.execute_batch(
            "
            PRAGMA journal_mode = WAL;
            PRAGMA foreign_keys = ON;
            PRAGMA busy_timeout = 5000;
            PRAGMA synchronous = NORMAL;

            CREATE TABLE IF NOT EXISTS users (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                username TEXT NOT NULL,
                username_lower TEXT NOT NULL UNIQUE,
                password_hash TEXT NOT NULL,
                created_at INTEGER NOT NULL
            );

            CREATE TABLE IF NOT EXISTS sessions (
                token_hash TEXT PRIMARY KEY,
                user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                device_name TEXT NOT NULL DEFAULT '',
                created_at INTEGER NOT NULL,
                expires_at INTEGER NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
            CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires_at);

            CREATE TABLE IF NOT EXISTS user_state (
                user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
                progress TEXT NOT NULL DEFAULT '',
                games_json TEXT NOT NULL DEFAULT '',
                scores_json TEXT NOT NULL DEFAULT '',
                version INTEGER NOT NULL DEFAULT 1,
                updated_at INTEGER NOT NULL DEFAULT 0
            );

            CREATE TABLE IF NOT EXISTS groups (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT NOT NULL,
                invite_code TEXT NOT NULL UNIQUE,
                created_by INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                created_at INTEGER NOT NULL
            );

            CREATE TABLE IF NOT EXISTS group_members (
                group_id INTEGER NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
                user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                joined_at INTEGER NOT NULL,
                PRIMARY KEY (group_id, user_id)
            );
            CREATE INDEX IF NOT EXISTS idx_group_members_user ON group_members(user_id);
            ",
        )?;
        Ok(Self {
            conn: Mutex::new(conn),
        })
    }

    pub fn create_user(&self, username: &str, password_hash: &str) -> Result<Option<UserRow>, rusqlite::Error> {
        let conn = self.conn.lock().unwrap();
        let now = now_unix();
        let lower = username.to_lowercase();
        let res = conn.execute(
            "INSERT INTO users (username, username_lower, password_hash, created_at) VALUES (?1, ?2, ?3, ?4)",
            params![username, lower, password_hash, now],
        );
        match res {
            Ok(_) => {
                let id = conn.last_insert_rowid();
                conn.execute(
                    "INSERT INTO user_state (user_id, progress, games_json, scores_json, version, updated_at) VALUES (?1, '', '', '', 1, ?2)",
                    params![id, now],
                )?;
                Ok(Some(UserRow {
                    id,
                    username: username.to_string(),
                    password_hash: password_hash.to_string(),
                }))
            }
            Err(rusqlite::Error::SqliteFailure(err, _))
                if err.code == rusqlite::ErrorCode::ConstraintViolation =>
            {
                Ok(None)
            }
            Err(e) => Err(e),
        }
    }

    pub fn find_user_by_username(&self, username: &str) -> Result<Option<UserRow>, rusqlite::Error> {
        let conn = self.conn.lock().unwrap();
        let lower = username.to_lowercase();
        conn.query_row(
            "SELECT id, username, password_hash FROM users WHERE username_lower = ?1",
            params![lower],
            |row| {
                Ok(UserRow {
                    id: row.get(0)?,
                    username: row.get(1)?,
                    password_hash: row.get(2)?,
                })
            },
        )
        .optional()
    }

    pub fn create_session(
        &self,
        token_hash: &str,
        user_id: i64,
        device_name: &str,
        ttl_secs: i64,
    ) -> Result<(), rusqlite::Error> {
        let conn = self.conn.lock().unwrap();
        let now = now_unix();
        let expires = now + ttl_secs;
        // Opportunistic cleanup of expired sessions
        let _ = conn.execute("DELETE FROM sessions WHERE expires_at < ?1", params![now]);
        conn.execute(
            "INSERT INTO sessions (token_hash, user_id, device_name, created_at, expires_at) VALUES (?1, ?2, ?3, ?4, ?5)",
            params![token_hash, user_id, device_name, now, expires],
        )?;
        Ok(())
    }

    pub fn find_session_user(&self, token_hash: &str) -> Result<Option<(i64, String)>, rusqlite::Error> {
        let conn = self.conn.lock().unwrap();
        let now = now_unix();
        conn.query_row(
            "SELECT u.id, u.username
             FROM sessions s
             JOIN users u ON u.id = s.user_id
             WHERE s.token_hash = ?1 AND s.expires_at > ?2",
            params![token_hash, now],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .optional()
    }

    pub fn delete_session(&self, token_hash: &str) -> Result<(), rusqlite::Error> {
        let conn = self.conn.lock().unwrap();
        conn.execute("DELETE FROM sessions WHERE token_hash = ?1", params![token_hash])?;
        Ok(())
    }

    pub fn get_user_state(&self, user_id: i64) -> Result<SyncRow, rusqlite::Error> {
        let conn = self.conn.lock().unwrap();
        let row = conn
            .query_row(
                "SELECT progress, games_json, scores_json, version, updated_at FROM user_state WHERE user_id = ?1",
                params![user_id],
                |r| {
                    Ok(SyncRow {
                        progress: r.get(0)?,
                        games_json: r.get(1)?,
                        scores_json: r.get(2)?,
                        version: r.get(3)?,
                        updated_at: r.get(4)?,
                    })
                },
            )
            .optional()?;
        Ok(row.unwrap_or(SyncRow {
            progress: String::new(),
            games_json: String::new(),
            scores_json: String::new(),
            version: 1,
            updated_at: 0,
        }))
    }

    pub fn save_user_state(
        &self,
        user_id: i64,
        progress: &str,
        games_json: &str,
        scores_json: &str,
    ) -> Result<SyncRow, rusqlite::Error> {
        let conn = self.conn.lock().unwrap();
        let now = now_unix();
        conn.execute(
            "INSERT INTO user_state (user_id, progress, games_json, scores_json, version, updated_at)
             VALUES (?1, ?2, ?3, ?4, 1, ?5)
             ON CONFLICT(user_id) DO UPDATE SET
               progress = excluded.progress,
               games_json = excluded.games_json,
               scores_json = excluded.scores_json,
               version = user_state.version + 1,
               updated_at = excluded.updated_at",
            params![user_id, progress, games_json, scores_json, now],
        )?;
        conn.query_row(
            "SELECT progress, games_json, scores_json, version, updated_at FROM user_state WHERE user_id = ?1",
            params![user_id],
            |r| {
                Ok(SyncRow {
                    progress: r.get(0)?,
                    games_json: r.get(1)?,
                    scores_json: r.get(2)?,
                    version: r.get(3)?,
                    updated_at: r.get(4)?,
                })
            },
        )
    }

    pub fn create_group(
        &self,
        name: &str,
        invite_code: &str,
        creator_id: i64,
    ) -> Result<Option<GroupRow>, rusqlite::Error> {
        let conn = self.conn.lock().unwrap();
        let now = now_unix();
        let res = conn.execute(
            "INSERT INTO groups (name, invite_code, created_by, created_at) VALUES (?1, ?2, ?3, ?4)",
            params![name, invite_code, creator_id, now],
        );
        match res {
            Ok(_) => {
                let id = conn.last_insert_rowid();
                conn.execute(
                    "INSERT INTO group_members (group_id, user_id, joined_at) VALUES (?1, ?2, ?3)",
                    params![id, creator_id, now],
                )?;
                Ok(Some(GroupRow {
                    id,
                    name: name.to_string(),
                    invite_code: invite_code.to_string(),
                    created_by: creator_id,
                    created_at: now,
                }))
            }
            Err(rusqlite::Error::SqliteFailure(err, _))
                if err.code == rusqlite::ErrorCode::ConstraintViolation =>
            {
                Ok(None)
            }
            Err(e) => Err(e),
        }
    }

    pub fn find_group_by_invite(&self, code: &str) -> Result<Option<GroupRow>, rusqlite::Error> {
        let conn = self.conn.lock().unwrap();
        conn.query_row(
            "SELECT id, name, invite_code, created_by, created_at FROM groups WHERE invite_code = ?1",
            params![code],
            |r| {
                Ok(GroupRow {
                    id: r.get(0)?,
                    name: r.get(1)?,
                    invite_code: r.get(2)?,
                    created_by: r.get(3)?,
                    created_at: r.get(4)?,
                })
            },
        )
        .optional()
    }

    pub fn get_group_for_member(
        &self,
        group_id: i64,
        user_id: i64,
    ) -> Result<Option<GroupRow>, rusqlite::Error> {
        let conn = self.conn.lock().unwrap();
        conn.query_row(
            "SELECT g.id, g.name, g.invite_code, g.created_by, g.created_at
             FROM groups g
             JOIN group_members gm ON gm.group_id = g.id
             WHERE g.id = ?1 AND gm.user_id = ?2",
            params![group_id, user_id],
            |r| {
                Ok(GroupRow {
                    id: r.get(0)?,
                    name: r.get(1)?,
                    invite_code: r.get(2)?,
                    created_by: r.get(3)?,
                    created_at: r.get(4)?,
                })
            },
        )
        .optional()
    }

    pub fn list_user_groups(
        &self,
        user_id: i64,
    ) -> Result<Vec<(GroupRow, Vec<GroupMemberRow>)>, rusqlite::Error> {
        let conn = self.conn.lock().unwrap();
        let mut stmt = conn.prepare(
            "SELECT g.id, g.name, g.invite_code, g.created_by, g.created_at
             FROM groups g
             JOIN group_members gm ON gm.group_id = g.id
             WHERE gm.user_id = ?1
             ORDER BY g.created_at DESC",
        )?;
        let groups: Vec<GroupRow> = stmt
            .query_map(params![user_id], |r| {
                Ok(GroupRow {
                    id: r.get(0)?,
                    name: r.get(1)?,
                    invite_code: r.get(2)?,
                    created_by: r.get(3)?,
                    created_at: r.get(4)?,
                })
            })?
            .collect::<Result<Vec<_>, _>>()?;

        let mut member_stmt = conn.prepare(
            "SELECT u.id, u.username, gm.joined_at
             FROM group_members gm
             JOIN users u ON u.id = gm.user_id
             WHERE gm.group_id = ?1
             ORDER BY gm.joined_at ASC",
        )?;

        let mut out = Vec::with_capacity(groups.len());
        for g in groups {
            let members = member_stmt
                .query_map(params![g.id], |r| {
                    Ok(GroupMemberRow {
                        user_id: r.get(0)?,
                        username: r.get(1)?,
                        joined_at: r.get(2)?,
                    })
                })?
                .collect::<Result<Vec<_>, _>>()?;
            out.push((g, members));
        }
        Ok(out)
    }

    pub fn join_group(&self, group_id: i64, user_id: i64) -> Result<(), rusqlite::Error> {
        let conn = self.conn.lock().unwrap();
        let now = now_unix();
        conn.execute(
            "INSERT OR IGNORE INTO group_members (group_id, user_id, joined_at) VALUES (?1, ?2, ?3)",
            params![group_id, user_id, now],
        )?;
        Ok(())
    }

    pub fn leave_group(&self, group_id: i64, user_id: i64) -> Result<bool, rusqlite::Error> {
        let conn = self.conn.lock().unwrap();
        let removed = conn.execute(
            "DELETE FROM group_members WHERE group_id = ?1 AND user_id = ?2",
            params![group_id, user_id],
        )?;
        if removed == 0 {
            return Ok(false);
        }
        let next_member: Option<i64> = conn
            .query_row(
                "SELECT user_id FROM group_members WHERE group_id = ?1 ORDER BY joined_at ASC LIMIT 1",
                params![group_id],
                |r| r.get(0),
            )
            .optional()?;
        match next_member {
            None => {
                conn.execute("DELETE FROM groups WHERE id = ?1", params![group_id])?;
            }
            Some(new_owner) => {
                conn.execute(
                    "UPDATE groups SET created_by = ?1 WHERE id = ?2 AND created_by = ?3",
                    params![new_owner, group_id, user_id],
                )?;
            }
        }
        Ok(true)
    }

    pub fn delete_group(&self, group_id: i64, owner_id: i64) -> Result<bool, rusqlite::Error> {
        let conn = self.conn.lock().unwrap();
        let deleted = conn.execute(
            "DELETE FROM groups WHERE id = ?1 AND created_by = ?2",
            params![group_id, owner_id],
        )?;
        Ok(deleted > 0)
    }

    pub fn list_group_members(&self, group_id: i64) -> Result<Vec<GroupMemberRow>, rusqlite::Error> {
        let conn = self.conn.lock().unwrap();
        let mut stmt = conn.prepare(
            "SELECT u.id, u.username, gm.joined_at
             FROM group_members gm
             JOIN users u ON u.id = gm.user_id
             WHERE gm.group_id = ?1
             ORDER BY gm.joined_at ASC",
        )?;
        let rows = stmt
            .query_map(params![group_id], |r| {
                Ok(GroupMemberRow {
                    user_id: r.get(0)?,
                    username: r.get(1)?,
                    joined_at: r.get(2)?,
                })
            })?
            .collect::<Result<Vec<_>, _>>()?;
        Ok(rows)
    }

    pub fn list_group_member_states(
        &self,
        group_id: i64,
    ) -> Result<Vec<GroupMemberStateRow>, rusqlite::Error> {
        let conn = self.conn.lock().unwrap();
        let mut stmt = conn.prepare(
            "SELECT u.id, u.username,
                    COALESCE(us.progress, ''),
                    COALESCE(us.games_json, ''),
                    COALESCE(us.scores_json, '')
             FROM group_members gm
             JOIN users u ON u.id = gm.user_id
             LEFT JOIN user_state us ON us.user_id = u.id
             WHERE gm.group_id = ?1
             ORDER BY gm.joined_at ASC",
        )?;
        let rows = stmt
            .query_map(params![group_id], |r| {
                Ok(GroupMemberStateRow {
                    user_id: r.get(0)?,
                    username: r.get(1)?,
                    progress: r.get(2)?,
                    games_json: r.get(3)?,
                    scores_json: r.get(4)?,
                })
            })?
            .collect::<Result<Vec<_>, _>>()?;
        Ok(rows)
    }
}
