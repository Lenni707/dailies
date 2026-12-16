# Dailies

One page for the daily games I play: Wordle, Krillion, Farflung, Plain, Chartered.

Click a game (or press its number) to open it in a new tab. It gets checked off for today. Streaks, history, and game scores (e.g. 3/6, 920, 100%) are saved in storage (shared with the Android app and widgets). The calendar shows each day with per-game score heatmaps; click a day to fix what you played or edit scores. A dedicated **Statistics & Trends** section features interactive score-over-time graphs and guess distribution histograms for each game.

Copy a game's result, open its score editor, and choose **Smart paste**. Review the detected score and date, then save. If clipboard access is unavailable, paste into the result field. Use the calendar to import a result for an earlier day.

Open **Stats** and choose a game to see its score trend and streaks. For Wordle, pasting the full share text also saves the color grid, with each guess and tile position shown in the date picker’s board.

On a phone: Share → Add to Home Screen for an app icon.

**Live:** https://dailies.okoloki.com/ (mirror: https://lenni707.github.io/dailies/)

## Android app

Download [dailies.apk](https://github.com/Lenni707/dailies/releases/download/android/dailies.apk), open it on the phone and allow installing from your browser. Long-press the home screen → Widgets → Dailies to add the 2×1, small, wide or large widget.

Signing secrets for CI (run once, from `android/`):

```sh
base64 -i release.p12 | gh secret set ANDROID_KEYSTORE_B64
gh secret set ANDROID_KEY_PASS < release.pass
```

## Why not embedded?

All five sites send `X-Frame-Options: DENY` or `frame-ancestors 'none'`, so browsers refuse to load them in an iframe. This page links out to them instead.

## Run locally

```sh
docker build -t dailies . && docker run --rm -p 8080:8080 -v dailies_data:/data -e COOKIE_SECURE=false dailies
# or static-only (no sync backend):
python3 -m http.server 8080
```

## Sync & self-hosting (Rust + SQLite)

The `server/` directory contains a lightweight Rust (Axum + SQLite + Argon2id) backend that serves the web app and syncs progress, custom games, scores, and Wordle boards across browsers and the Android app (including home-screen widgets).

- **Account & Sync**: Click **Sync & Backup** in the footer to sign in or create an account.
- **Export / Import**: Export your current cookie/local progress as `.json` or copy it, then import (merge or replace) into your account. You can also paste raw `document.cookie` output from `lenni707.github.io/dailies`.
- **Deploy**: Run `./deploy.sh` to build the `linux/amd64` container locally and deploy it to the server via Docker Compose. Set `ALLOW_SIGNUP=false` in `docker-compose.yml` once your account is created to close new registrations.

## Add a game

Use **Edit games** under the list (works on the website and in the app). The built-in defaults are `DEFAULT_GAMES` in `app.js`.
