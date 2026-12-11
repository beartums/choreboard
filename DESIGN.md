# choreboard — design

Household chores as a **calendar**. Schedule rules supply the defaults; an
override for a specific date wins on that date and nowhere else. When the
date passes, the rules are in charge again — there is nothing to undo.

> "Next week, swap my Sunday dog walk for Mom's Wednesday" puts each of us on
> the other's day for those two dates. Every other Sunday is still mine.

Most chore apps store only the rule, so a one-off change means editing the
rule (and remembering to put it back) or deleting and re-creating it (and
losing history). Here the calendar is **computed, never stored**: what is due
on a date is `rules(date)` with `overrides(date)` applied on top. Nothing is
written per day until something *happens* on it.

## Principles

1. **The calendar is a pure function** of rules, overrides and a date range
   (`choreboard/calendar.py`). No database, no clock, no I/O — fully tested.
2. **History never hangs off a rule.** Outcomes and ledger entries are keyed
   by the occurrence (chore, date, source), so editing or deleting a rule can
   never orphan or erase what already happened.
3. **Points are an append-only ledger** with a reason on every entry.
   Balances are sums. Nothing is deducted automatically: a deduction is
   always a person's explicit decision with a note.
4. **API first.** The API is the product; the web UI and nav are clients.
5. **Everyone signs in as themselves.** Kids participate as adults. Roles
   exist in the data; permissions are one policy function, permissive for
   now and tightened later in one place.

## Model

| Entity | Holds |
|---|---|
| person | name, colour, identity (email from the signed-in token), role |
| chore | title, description, points, icon |
| rule | chore, person, pattern, daily window (start time, due time), first/last date. Editable. |
| override | chore, date, kind, reason, who, `group_id` |
| outcome | occurrence key, status, who did it, note, when |
| ledger | person, ±points, kind, note, outcome link |

**Patterns:** a set of weekdays; every *N* days from an anchor date; or one
date. Optional start and end dates bound any pattern.

**Override kinds**, each for one date:

- `reassign` — a rule's occurrence on that date goes to another person.
- `skip` — a rule's occurrence on that date doesn't happen.
- `add` — an extra occurrence of a chore for a person on that date.

A **swap** is two `reassign` overrides sharing a `group_id`; it is created and
undone as one unit, and carries one reason.

**Occurrence key.** A rule-derived occurrence is `(chore, date, "rule", rule_id)`;
an added one is `(chore, date, "add", override_id)`. The key does not include
the person, so reassigning an occurrence keeps its identity — an outcome
recorded against it stays attached.

## Outcomes (the household's model)

| Outcome | Meaning | Points |
|---|---|---|
| done | the assignee did it | + assignee |
| skipped | didn't need doing | none |
| failed | the assignee didn't do it | − assignee, explicit amount, reason required |
| covered | someone else did it, no fault | + the person who did it |
| failed & covered | someone else did it instead | + coverer, − assignee (explicit) |

**Points always go to whoever did the chore** — the assignee for `done`, the
person named in `done_by` for `covered` and `failed_covered` — whether or not
the schedule or an override had them on it.

A *swap* is planned ahead (overrides); *covered* is what happened on the day
(an outcome). Both exist because both happen.

**Swaps are any two occurrences, any distance apart** — tomorrow's for one
months away; nothing in between changes. Each side is independent once made:
when one side is done, the other (still undone) side can be swapped again with
yet another occurrence. Later overrides win, so undoing that second swap puts
the occurrence back to what the first swap said. A swap can only be undone as a
whole while neither of its sides has an outcome.

## Sign-in

- **Browser:** behind Pomerium. The app verifies Pomerium's signed assertion
  (`X-Pomerium-Jwt-Assertion`, against Pomerium's JWKS), not a plain header.
- **Machines** (nav, automations): scoped API tokens.
- **Later, if ever public:** its own OIDC against Authentik.

## Build order

1. Calendar engine + tests. ✅
2. Storage (SQLite), outcomes, ledger, swaps. ✅
3. HTTP API (FastAPI), CRUD, tokens, Pomerium verification. ✅
4. Container, CI (tests + multi-arch image), deploy in griflab `tools`. ✅
5. Web UI: setup, then the calendar. ✅
6. nav widget via a token. ← next

Out of the first version: rewards, streaks, photos, notifications.

## Decisions made in step 2

- **One live outcome per occurrence.** Recording a second is a conflict; undo
  the first. An undone outcome stays in the table (`undone_at`, `undo_note`).
- **Undo appends.** Each ledger entry of an undone outcome gets a `reversal`
  entry; the ledger is never updated or deleted.
- **Planned vs recorded.** A `skip` *override* (planned ahead) makes the
  occurrence not happen; a `skipped` *outcome* (recorded on the day) says it
  didn't need doing. Overrides and swaps are refused on an occurrence that
  already has an outcome, and a swap can't be undone while either side has one.
- **Notes are required** for failed, covered, failed_covered, swaps, undos and
  adjustments. `failed` requires `deduct` stated explicitly (0 is allowed).
- **Points are copied** into the ledger when earned, so changing a chore's
  points later doesn't rewrite history.
- **Deleting a rule** removes its overrides (they have nothing left to
  change) but never its outcomes or points.
- **The first person** is created by `bootstrap` (no actor), as an admin, and
  only while nobody exists.

## Decisions made in step 3

- **Sign-in is verified, never trusted.** The Pomerium assertion's signature
  (ES256/RS256 against the JWKS), expiry and audience are all checked. A plain
  identity header is ignored.
- **Auto-join** (on by default): someone Pomerium let in, with no person yet,
  becomes a member named from the token. Before setup, they may only run setup.
- **Tokens** are stored as a sha256 hash, shown once, act in their owner's name,
  and can be revoked. `act_as` is the scope nav needs. Tokens can't create
  tokens or run setup.
- **One request at a time.** A single SQLite connection behind an asyncio lock:
  simpler than a pool, and a household doesn't need concurrency.
- **`/healthz` is unauthenticated** (for probes); everything else needs a caller.

## Decisions made since

- **A daily time window** (v0.4.0): `available` is the start of the day's
  window ("not before"), `due` its end ("done by"); either alone is fine, and
  the start must be before the due time. Nothing is enforced against the clock
  yet -- it is shown and sorted by. Migration 3 adds the column; old rules
  have no start time.
- **Rotations** are all of a chore's weekday rules, grouped by their date
  range; a chore can have several (a summer rotation, a new one from next
  month). Overlapping rotations both apply on the shared days, so the UI warns
  and offers to end the earlier one the day before the later one starts.
- **A rule begins the day it was made** (v0.4.2) unless it has an explicit
  first day -- earlier or later. A schedule entered today doesn't reach back
  and fill in the past. The creation day is the stored UTC timestamp read in
  the pod's local time (TZ), and editing a rule keeps it. Tests backdate their
  fixtures so the fixed dates they use stay covered whatever day they run.
- **Sign-in tolerates 60 s of clock skew** (v0.4.1) between Pomerium's node and
  this pod's, and logs every rejected assertion with its reason.
- **What was recorded is always on the calendar** (v0.4.3). A live outcome
  whose day the rules no longer produce -- the rule was edited, deleted, or
  now begins later -- is still returned, flagged `unscheduled`, with its
  assignee, and can be undone. Otherwise points would appear from nowhere.
- **Notifications** (v0.5.0, `notify.py`): every change emits an event naming
  who it's about; each person subscribes per event and channel, for all their
  chores or one chore ("new chore" is household-wide). Nobody hears about
  their own actions. Deliveries go through an outbox the worker sends outside
  the request lock, with backoff (1 m, 5 m, 30 m, 2 h) then `failed`; every
  attempt's error is kept and shown. A notification failing never fails the
  action. Email: SMTP (Gmail app password). Discord: a bot that DMs a numeric
  user id. WhatsApp deferred: Meta's Business Platform needs pre-approved
  templates and per-message fees; unofficial clients get numbers banned.
  Reminders (before due / overdue) deferred.
- **An in-app inbox** (v0.5.1): any event a person hasn't ignored -- a
  subscription on any channel -- also lands in `notifications`, once, with a
  read state, for a notifications page later. `app` is a subscription channel
  meaning "inbox only". Ignoring (no subscription) is the default and stores
  nothing for that person. API: `GET /api/me/inbox[?unread=true]`,
  `POST /api/me/inbox/read {ids?, read}`.
- **Credentials set from the app** (v0.6.0, `settings.py`): an admin stores
  SMTP and Discord credentials on the Settings page; secrets are encrypted
  (Fernet, key = sha256 of `CHOREBOARD_SECRET_KEY` from the environment, never
  the database), write-only through the API, and refused without a key.
  Environment variables still win. Senders are rebuilt from settings on every
  worker pass, so a change applies at once. **First real permission rule:**
  `settings.read`/`settings.write` are admin-only.
- **Tokens are admin-only** (v0.6.1): a token with `act_as` can act as anyone,
  so minting, listing and revoking them is `tokens.read`/`tokens.write`,
  admins only. The Settings → API tokens page shows a new token once.
- **Joining the Discord server** (v0.7.0): the bot can only DM people it
  shares a server with. An admin sets the server's invite link in Settings
  (`discord.invite`, also `CHOREBOARD_DISCORD_INVITE`); everyone's Discord
  card shows **Join the server**, and **Ask an admin to add me** emits
  `discord_request` to every admin -- always into their inbox (no
  subscription needed), plus email/Discord if they subscribe. Once a day per
  person.

## Permissions (v0.8.0)

`policy.py` is the one place. **Members** mark *their own* chore done (and
undo that) inside its window -- from its start time, or the start of its day,
to one hour after its due time, or after the end of its day -- propose swaps of
their own chores, answer swap requests made to them, and manage their own
notification settings. **Admins** do everything at any time: every outcome for
anyone, immediate swaps, chores, schedules, people, points, settings, tokens.
`policy.reason` returns why not, in words; the calendar API returns, per entry
and for the caller, `can` (allowed actions) and `cannot` (why not, for the
common ones), so the UI offers exactly what the server permits.

**Swap requests** (migration 7): a member's proposal is tentative --
both days carry `pending_swap` and nothing moves -- until the other side
approves (the swap runs, after re-checking both chores are still as they
were) or declines; the asker can cancel; a request expires when its earlier
day passes. `swap_requested` always reaches the other person's inbox.

**Undoing swaps** (v0.8.2): swaps stack, and an undo peels the newest off first
-- a swap can only be undone while it's the latest change on both its days
(otherwise: "a later swap on <day> has to be undone first"). Admins undo at
once; a member who's part of the swap asks (a swap request of kind `undo`),
approved by the other side. While any request is pending, neither of its days
can be swapped, given or skipped.

**Settling a pending swap** (v0.9.0): an admin's swap, give or skip on a
pending day says how to settle the request first (`pending: approve|decline`);
without it the API answers 409 `code: pending_swap` with the request, and the
UI asks. Members still can't override a pending day.

**Acting as someone** (v0.9.0): with an `act_as` token, `X-Choreboard-Via:
<admin email>` alongside `X-Choreboard-As` means an admin is acting as that
person (nav's 👤). Choreboard checks the Via person is an active admin; the
target's permissions apply; `via_id` is recorded on outcomes, overrides, swap
requests and events, and notifications read "Tucker (Eric, as Tucker)".
In the app itself (v0.10.0) an admin picks 👤 → a person; the browser sends
`X-Choreboard-Act-As: <person id>` with the Pomerium-signed request, checked
and recorded the same way. Per tab (sessionStorage); a 403 drops it.

**Hand-offs** (v0.10.0): a member can ask someone to take their chore that day
(a request of kind `give`, both sides the same occurrence). Tentative until
the other person accepts; then it's a reassign override. Admins give directly.

**Avatars** (`avatars.py`): no images are stored. `CHOREBOARD_AVATAR_URL` is a
template pointing at another service; every person the API returns carries
`avatar_url` (null without a template or an email), request views
`from_/to_avatar_url`, inbox items `actor_name`/`actor_avatar_url`, and an
admin acting as someone `via_avatar_url`. The UI rings each picture in the
person's colour and falls back to the colour dot when there's none or it fails.

## Anyone's chores and logging (v0.16.0)

A rule may have no person (an "Anyone" chore). Whoever marks it done is recorded as its assignee and
earns its points; there is nothing to miss, cover or swap. It shows in
everyone's "mine". Separately, a chore can be **logged** on a day
(`POST /api/log`): an `add` override in a `log_…` group plus a `done`
outcome, in one transaction; undoing the outcome removes the override too.
Members log only themselves and only today; admins log anyone, any day up
to today. Migration 10 rebuilds `rules` to drop NOT NULL, with foreign keys
off around migrations (SQLite's documented procedure) and checked after.
