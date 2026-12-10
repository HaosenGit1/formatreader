# Notes (notes.html)

A notes page next to the file reader, linked from the front page footer. It is a
separate page: it never sees files opened in FormatReader.

- Write or speak a note (Web Speech API; voice needs the internet in Chrome).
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
- The list is grouped Earlier / Yesterday / Today / Later; yesterday and today sit side by
  side when there is room; every group folds away.
- Watch, calendar (Chinese lunar dates and festivals on Chinese browsers), and a summary
  for this or last week / month or any dates, to copy or print.
- Works offline (the site's service worker stores the page once visited). Notes live in
  `localStorage` (`fr.notes`). Export / Import a JSON file (also reads backups of the old
  single-file 语音记事本).

## Sync

Optional, off until the visitor turns it on. Anyone can use it. Only notes sync: the
page says so on the lock screen, in the Sync menu and at the bottom ("Only notes sync.
Files open on your device and are never uploaded.").

- **Account = passkey** (Face ID, Touch ID, Windows Hello, a phone). No e-mail, no
  password. The same passkey locks the page when it is opened again and after 10 minutes
  away.
- **End-to-end encrypted.** The first device makes a random AES-256 *notes key* and keeps it
  in IndexedDB. Notes are encrypted (AES-GCM) before upload; the server stores only the
  ciphertext and cannot read it.
- **Other devices** get the notes key in one of two ways:
  1. *PRF wrap* — the passkey's PRF secret (WebAuthn `prf` extension) encrypts the notes
     key; a device with the same synced passkey (iCloud Keychain, Google Password
     Manager…) produces the same secret, so signing in is enough.
  2. *Link code* — a signed-in device shows a 16-character one-time code (80 bits, valid
     10 minutes); typing it on the new device hands over the key. For passkeys without PRF.
- **Merging**: per note, the newest change wins; deletions leave a marker for 90 days.
  Writes carry the version read, so two devices never overwrite each other (409 → merge
  again).

### API (`api/notes`, AWS Lambda behind `formatreader.com/api/notes/*`)

| Route | |
|---|---|
| `POST /register/start`, `/register/finish` | make a passkey account (≤ 10 per address per day) |
| `POST /login/start`, `/login/finish` | sign in (≤ 120 per address per hour); returns a 12-hour session |
| `GET /data`, `PUT /data` | the encrypted notes (≤ 1 MB, ≤ 5,000 writes per account per day) and PRF wraps |
| `PUT /wrap` | store the notes key wrapped for one of your passkeys |
| `PUT /link`, `POST /link/take` | one-time device link (10 minutes, taken once) |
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
