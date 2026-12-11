# Notes (notes.html)

A notes page next to the file reader, linked from the front page footer. It is a
separate page: it never sees files opened in FormatReader.

- Three languages: Chinese, English, Spanish — the page, dates (明天 / tomorrow / mañana),
  repeats (每周三 / every Wednesday / cada miércoles), importance and closing phrases. The header's
  language bar (中文 · English · Español) chooses; otherwise the browser's language decides.
- Write or speak a note. Online voice: the browser's Web Speech API (needs the internet in
  Chrome). Offline voice (menu → 离线语音, opt-in): Whisper base (8-bit) in a worker with
  transformers.js + the ONNX runtime; the model (~79 MB) is served from formatreader.com/models/
  (uploaded by `scripts/whisper-model.sh upload`, not in git; the site deploy leaves models/
  alone) and kept in Cache Storage. Recording stops after ~1.5 s of quiet; Chinese output is
  converted to simplified characters (opencc-js). Not part of FormatReader's "store everything".
  Saying "说完了", "I'm done", or a lone "关掉" / "stop" after a pause ends dictation
  (`src/notes/voice-words.ts`).
- The day a note mentions is picked up ("下周三", "月底", "next Friday", "in 2 weeks"…,
  `src/notes/dates.ts`, tested in `tests/notes/dates.test.ts`). Notes without a date
  belong to the day they were written.
- Repeating notes (`src/notes/repeat.ts`, `tests/notes/repeat.test.ts`): every day, weekdays,
  every week / 2 weeks, every month (a day, or the last day), every year — picked from the
  ↻ menu or understood from the words ("每周三开例会", "每月15号还信用卡", "every monday").
  Ticking one keeps that round as a done note (`of` = the note's id, so summaries count it)
  and moves the note to its next date (missed rounds are skipped). The calendar marks later
  rounds with a gold ring.
- Days are a strip to swipe through (touch, trackpad, or ‹ Today ›): from the day before yesterday
  to a month ahead, three equal days in view; each day's lift (scale, gold edge, shadow) follows
  its distance from the middle every frame — continuous while swiping, no triggers; today
  keeps its gold dot. It snapping one day at a time; one day per screen on phones (today
  first). Earlier unfinished notes sit above it, notes beyond the month below. Clicking a day in
  the calendar scrolls the strip to it. The strip moves on at midnight.
- Repeating notes show, lightly, on every day of the strip they come back on: one small dashed
  gold line (↻ text · how often); a click jumps to the note itself.
- The front page's Notes link wears a small gold "New" until this device opens the page.
- Importance, two levels: ★ 重要 and ★★ 很重要 — from the star buttons or the words (紧急, 马上 →
  很重要; 重要, 尽快 → 重要). More important notes come first within a day.
- 完成情况: a remark under each note, in another typeface (Kaiti / italic).
- A file dropped on the page becomes one line, "处理：<file name>". Only the name is read.
- Watch, calendar (Chinese lunar dates and festivals in Chinese), and a summary for this or last
  week / month or any dates: totals, then day by day what was done (✓) and not (○), with each
  note's 完成情况. The summary can be edited in place before copying or printing; edits stay in
  the summary, the notes are not changed (the user's choice).
- Month end: on a month's last day (or the first visit after it) the page downloads that
  month's copy once (`记事本-2026年11月.json`, restorable with Import) and offers "发送到邮箱":
  a `mailto:` link opens the visitor's own mail app with the month's summary filled in, to the
  address set in "每月邮箱" (kept on the device). Nothing goes through this site — the user chose
  this over the site sending mail (which would see the notes in plain text).
- "清空记事" asks first: download then clear, e-mail then clear, clear now, cancel. With sync on,
  the notes are cleared on every device (deletion markers).
- Works offline (the site's service worker stores the page once visited). Notes live in
  `localStorage` (`fr.notes`). Export / Import a JSON file (also reads backups of the old
  single-file 语音记事本).

## Sync

Optional, off until the visitor turns it on. Anyone can use it. Only notes sync: the
page says so on the lock screen, in the Sync menu and at the bottom ("Only notes sync.
Files open on your device and are never uploaded.").

- **The account** is light: a name the visitor picks, Face ID (a passkey) where the device has
  it, and two birthdays — of the person who loves you most and of the person you love most.
  No e-mail, phone or password. A device stays signed in (30-day session, renewed by every
  sync), so the page opens straight away; "Lock" locks it until Face ID.
- **End-to-end encrypted.** The first device makes a random AES-256 *notes key* (IndexedDB).
  Notes are encrypted (AES-GCM) before upload; the server stores only ciphertext.
- **Another device** opens the notes in one of these ways:
  1. *Face ID only* — the passkey's PRF secret wraps the notes key; the same synced passkey
     (iCloud Keychain, Google Password Manager) opens it without typing anything.
  2. *Face ID + the two birthdays* — when the passkey gives no PRF secret.
  3. *Name + the two birthdays* — devices without Face ID. PBKDF2 (600,000 rounds) turns
     name + birthdays into two keys: one unwraps the notes key (never sent), the other
     (`auth`) proves the account; the server keeps only its hash. 10 wrong tries per name per
     day. Birthdays are guessable by people who know you and by whoever holds the database
     (who would still pay 600,000 rounds per guess) — weaker than a random key, chosen for
     ease of use.
  **3 of 4.** The four: Face ID / Touch ID (a passkey), the name, birthday A, birthday B. Any
  three open the account: name + A + B; passkey + A + B; passkey + name + one birthday (the
  server keeps the notes key also wrapped under name + A and name + B, and hands those only to
  passkey sign-ins — the session token records `p: 1`). A taken name tells the visitor so,
  unless name + both birthdays match: then it signs them in (and adds this device's passkey).
  Labels follow the device: 刷脸 on iPhone/iPad, 指纹 (Touch ID) on a Mac.
  4. *QR code* — a synced phone scans a code shown on the other screen (or the reverse); the
     secret is only in the URL `#fragment`, and the new device adds its own passkey.
- **Merging**: per note, the newest change wins; deletions leave a marker for 90 days.
  Writes carry the version read, so two devices never overwrite each other (409 → merge
  again).

### API (`api/notes`, AWS Lambda behind `formatreader.com/api/notes/*`)

| Route | |
|---|---|
| `POST /register/start`, `/register/finish` | make a passkey account (≤ 10 per address per day) |
| `POST /login/start`, `/login/finish` | sign in (≤ 120 per address per hour); returns a 30-day session (renewed by `GET /data`) |
| `GET /data`, `PUT /data` | the encrypted notes (≤ 1 MB, ≤ 5,000 writes per account per day) and PRF wraps |
| `PUT /wrap` | store the notes key wrapped for one of your passkeys |
| `POST /secret/start`, `/secret/login`, `/secret/register`, `PUT /secret`, `POST /secret/get` | name + two birthdays (10 wrong tries per name per day) |
| `POST /link/new`, `PUT /link`, `POST /link/check`, `POST /link/take` | QR links (15 minutes, used once) |
| `DELETE /account` | remove the account, its passkeys and the synced copy |

Sessions and sign-in states are HMAC-signed tokens (no server sessions); each challenge
works once. The session travels in `X-Session` (CloudFront's OAC signature uses
`Authorization`), and request bodies carry `x-amz-content-sha256` for the same reason.
Error codes avoid 403, which the distribution maps to the front page.

Storage: DynamoDB table `formatreader-notes` (see `api/notes/store-dynamo.mjs` for the
keys). Tests use `store-memory.mjs` with the same behaviour (`tests/notes/api.test.ts`).

### Running it

- Local: `npm run notes-api` (in-memory API on :8791) and `npm run dev`; Vite forwards
  `/api/notes`. Passkeys work on `localhost`.
- AWS: `npm run deploy:notes-api` (`scripts/setup-notes-api.sh`) creates or updates the
  table, role, function, function URL and the CloudFront behaviour. The session secret is
  kept in `~/.formatreader/notes.env`; replacing it only signs everyone out.
- The page itself deploys with the site (`notes.html` is a Vite input).

### The read-only promise

`tests/core/read-only.test.ts` allows exactly two exceptions here: `src/notes/sync.ts`
(one `fetch`, to `/api/notes`, sending only sealed data) and `src/notes/backup.ts`
(Export, a new file download). `tests/notes/sync-scope.test.ts` checks that notes code
never imports the file viewer and that `notes.html` can only connect to this site.
