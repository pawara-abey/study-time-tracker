# Daily Study Time Tracker (PWA)

A personal, offline-first study tracker. Plain HTML, CSS and JavaScript. All data stays on your device (localStorage). No account, no server.

## Files
- `index.html` - screens and dialogs
- `styles.css` - themes (dark/light) and layout
- `app.js` - all logic: timer, sessions, subjects, history, statistics, backup
- `manifest.json` - PWA details (name, icons, colors)
- `service-worker.js` - offline cache
- `icons/` - app icons

## Run locally
Service workers need `http://localhost` or `https`. Opening `index.html` directly works, but offline install does not.

    cd study-time-tracker
    npx http-server -p 8080

Then open http://localhost:8080

## Publish an update
1. Change `CACHE_VERSION` in `service-worker.js` (v1 to v2).
2. `git add .`, `git commit -m "Update"`, `git push`.
3. Reopen the app twice on the phone.

## Backup
Settings > Backup > Export. Do this regularly. Browser data can be cleared by the phone.
