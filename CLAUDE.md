# canIfly

An EVE Online doctrine skill checker. Corporations and alliances upload their
doctrine fits; a logged-in pilot sees every fit their corp and alliance fly,
whether their character meets the **minimum** and **recommended** skills for
each, and what is missing (with training time).

Sister project to **nexum** (the wormhole mapper, ~/projects/404/pathfinder,
github GQuantrill/eve-nexum). This repo was started from nexum's skeleton:
same stack, security patterns, Docker/Traefik deploy and 10-language i18n.
There is NO shared package; the code was copied and will drift on purpose.
When a pattern is missing here, look at how nexum does it before inventing
one, but never import from or edit nexum from this project.

## Rules (from the owner; follow exactly)

- The app is **canIfly** in the UI; `canifly` for packages, Docker and DB names.
- Commits and PRs: NO Co-Authored-By trailer and no Claude/AI attribution.
  Only the owner's git identity appears.
- Chat replies in plain ASCII (no em-dashes, curly quotes, arrows, emoji):
  they corrupt in the owner's terminal.
- Text the owner will paste somewhere goes on the clipboard (`pbcopy`), with
  every line under about 70 characters. Don't print it for them to copy.
- Push only when asked. Batch work locally.
- **All user-facing text goes in all 10 locales** (web/src/i18n/locales/
  en de nl fr es pt zh ko ja ru). `yarn test` in web/ fails on a missing key.
  EVE game data (ship, module, skill names) stays English and is not translated.
  Translations are written and reviewed by Claude only; the owner has decided
  they will not be checked by native speakers. Not a known gap: don't list it.
- Don't change CSS sizes the owner has set.
- Security matters: this will run live with real EVE tokens. Treat auth,
  sessions, cookies, SSRF, ReDoS and access control as security-sensitive.
  Every route that reads or writes org data must check the pilot's org.
- Self-hosters never need setup changes for a release: new env vars default to
  the old behaviour.
- Never name or thank players in release notes.
- CI: announce it, run `gh pr checks --watch` in the background, check the
  PR state before merging.
- Before asking to ship, restate known gaps (or say "none known") and ask
  fix-first or ship.
- Branch names can't start with `qa/` or `release/`.
- Use yarn (classic). Never `npm install` (it mangles yarn.lock).
- Localhost data is disposable.

## Layout

```
server/   Express 4 + pg, TypeScript (NodeNext ESM, .js import suffixes)
  src/index.ts          app setup: helmet, CORS, pg sessions, CSRF origin guard, limiters
  src/config.ts         ALL env parsing/validation (fatal on bad config)
  src/migrate.ts        numbered migrations (append only; never edit a shipped one)
  src/routes/auth.ts    EVE SSO login/callback/logout/me
  src/routes/admin.ts   site admin: users (siteAdmin/blocked), org managers
  src/routes/fits.ts    POST /api/fits/parse (EFT -> items + minimum skills)
  src/routes/doctrines.ts  doctrine + fit CRUD, skill levels (org-checked)
  src/services/doctrines.ts  mergeSkillLevels, fit detail, recomputeAllFits
  src/services/pilotSkills.ts, skillCheck.ts, fitCheck.ts  ESI skills, math, fit checks
  src/services/access.ts  login gate, managedOrgs(), memberOrgs()
  src/services/sde/     SDE: parse (pure JSONL parsers), importer (one-transaction
                        replace), zip (download/stream), update (lock, version
                        check, daily schedule), requirements (recursive skills)
  src/services/fits/    eft (pure EFT parser), resolve (names -> SDE, skills)
  src/scripts/sde-import.ts  one-shot import CLI (`importer` compose service)
  src/utils/            eveJwt (SSO token verification), eveToken (refresh +
                        scope check), tokenCrypto (AES-GCM at rest), esi (UA), logger
  src/test/             integration harness (throwaway Postgres in Docker)
web/      React 19 + Vite + react-router + i18next
  src/pages/            Landing, Doctrines (list), DoctrinePage, FitPage, Admin
  src/lib/              useApi (fetch hook), format (durations, levels, images)
  src/styles/tokens.css colour tokens from nexum; use vars, never raw hex
docker-compose*.yml, build-traefik.sh   same deploy shape as nexum
```

Dev ports: web 5176 (strictPort), server 3002, clear of nexum (5174/3001).

## Running locally

```
docker run -d --name canifly-pg -e POSTGRES_USER=canifly \
  -e POSTGRES_PASSWORD=canifly -e POSTGRES_DB=canifly \
  -p 5433:5432 postgres:16
cd server && cp ../.env.example .env   # set PG_PORT=5433, PG_PASSWORD,
                                       # NODE_ENV=development, EVE_* (dev app),
                                       # FRONTEND_URL=http://localhost:5176,
                                       # EVE_CALLBACK_URL=http://localhost:5176/auth/callback
yarn sde:import          # optional: the server also imports ~60s after boot
yarn dev
cd web && yarn dev
```

Tests: `yarn test` in server/ starts its own throwaway Postgres in Docker when
none is reachable (CANIFLY_TEST_DB=skip to skip the DB suites). Server gate is
`npx tsc --noEmit` + `yarn test`; web gate is `yarn lint && yarn test && yarn build`
(`npx tsc -b`, not `tsc --noEmit -p .`, which checks nothing).

## Access model (built)

- Anyone with an EVE character can log in, unless ACCESS_CORP_IDS /
  ACCESS_ALLIANCE_IDS are set (self-hosted, single-org installs).
- `users.site_admin`: site-wide admin. ADMIN_CHAR_ID is always one and can't
  be demoted or blocked. Checked against the DB on every admin request.
- `org_managers (org_kind, org_id, character_id)`: who manages a corp's or
  alliance's doctrines. Only counts while the pilot is CURRENTLY in that org
  (corp/alliance refreshed from ESI at each login). Site admins add the first
  manager per org in the Admin page.
- A pilot sees the doctrines of their current corp and alliance (memberOrgs).

- Corp/alliance are re-checked with ESI's public /characters/affiliation/
  when older than 30 min (services/affiliation.ts), in /auth/me and every
  /api/doctrines request; a pilot who leaves a single-org install's allowed
  corp is signed out. ESI failure keeps the stored values.
- doctrine_history records every doctrine/fit/level change (user_id NULL =
  SDE recompute). Managers see it on the doctrine page (GET /:id/history).

## What to build next (the actual product)

1. **SDE import: DONE.** Migration 2 tables: sde_categories, sde_groups,
   sde_types (English names, lower(name) index), sde_type_skills (DIRECT
   requirements only, from requiredSkill1..6 attrs 182/183/184/1285/1289/1290,
   levels 277/278/279/1286/1287/1288), sde_skills (rank = attr 275, primary/
   secondary attribute ids 180/181 -> 164 cha..168 wil), sde_meta
   ('sde_version' = CCP build). Only these are kept, not all dogma.
   resolveRequiredSkills(typeIds) walks prerequisites (recursive CTE).
   Import replaces every row in one transaction (DELETE, not TRUNCATE, so
   readers aren't blocked) and refuses an SDE with < 10k types. An advisory
   lock allows one import at a time. Docker: `importer` service runs first,
   the server checks daily at SDE_CHECK_UTC (default 11:30) and ~60s after
   boot; SDE_AUTO_UPDATE=0 turns that off. `yarn sde:import [zip]` locally.
   sde_alpha_caps (migration 4, from cloneGrades.jsonl) = alpha clone skill
   caps. IMPORT_FORMAT in importer.ts: bump it when the importer stores
   something new, and every install re-imports on its next check even if
   CCP's build is unchanged. Admin page shows build/last check + Check now.
2. **Fit parsing: DONE.** services/fits/eft.ts parses EFT text (no regex on
   input; caps 20k chars, 500 lines, 400 chars/line; skips empty slots and
   pyfa mutation blocks; /OFFLINE; xN). resolve.ts matches names to the SDE
   (case-insensitive, published wins), splits "Module, Charge" only when the
   whole name is unknown, reports unknown items/charges by line, and computes
   minimum skills from categories ship/module/charge/drone/implant (incl.
   boosters)/subsystem/fighter (SKILL_CATEGORIES; cargo junk doesn't count;
   recomputeAllFits re-derives from category, not the stored flag). POST /api/fits/parse {eft}
   (signed in) returns { ship, fitName, items, unknown, skills }.
3. **Doctrines schema + API: DONE.** Migration 3: doctrines (org_kind,
   org_id, name unique per org case-insensitive, description), fits
   (doctrine_id, name, ship_type_id, eft_text, items jsonb), fit_skill_levels
   (required_level from the SDE, 0 if hand-added; min_level >= required,
   raised by managers; recommended_level >= min or null). mergeSkillLevels()
   re-computes on a new EFT and keeps manager levels; recomputeAllFits() runs
   after every SDE import that changed the build. routes/doctrines.ts under
   /api/doctrines: GET / (pilot's orgs + doctrines), POST /, GET/PATCH/DELETE
   /:id, POST /:id/fits {eft, name?, acceptUnknown?}, GET/PUT/DELETE
   /fits/:fitId, PUT /fits/:fitId/skills {skills:[{skillId,min,recommended}]}.
   Read = current corp/alliance member (else 404); write = managedOrgs (403).
   The pilot is re-read from users each request (blocked -> 401). Caps: 200
   doctrines per org, 50 fits per doctrine.
4. **Manager UI: DONE** (web/src/pages/DoctrinePage.tsx, FitPage.tsx): create
   doctrines per managed org, edit/delete, paste EFT (unknown lines shown,
   "save anyway"), rename/replace/delete fits, edit min/recommended levels,
   add a skill by name (GET /api/fits/skills). Two-click ConfirmButton, no
   browser dialogs. Original brief:
   **Manager UI**: org managers create doctrines, paste fits, review computed
   minimum skills, set recommended levels. Routes check managedOrgs().
5. **Pilot skills: DONE (server).** services/pilotSkills.ts fetches skills,
   attributes and (if granted) the skill queue from ESI for the user's OWN
   character; cached per character for ESI's Expires (30s..5min), one shared
   in-flight fetch per character. utils/esi.ts tracks ESI's error limit for
   the whole process and fails fast (EsiBackoffError -> 503 esi_busy) instead
   of sending. services/skillCheck.ts (pure): SP table 250/1415/8000/45255/
   256000 x rank, SP/min = primary + secondary/2 (omega rate), checkFit()
   on ACTIVE levels -> status can_fly | min_only | missing, gaps with train
   seconds from current SP and queue finish dates. Routes: GET
   /api/doctrines/check (badges for every visible fit; no ESI call when there
   are none) and GET /api/doctrines/fits/:fitId/check (named gaps), both on
   esiLimiter. Errors: 409 scope_missing / relogin_needed (TokenInvalidError),
   503 esi_busy, 502 esi_unavailable. Alpha clones: detectClone() (any
   active < trained = alpha; any skill used above its alpha cap = omega;
   else unknown, timed as omega); alphas train at half speed; gaps and fits
   flag levels above the alpha cap (needsOmega / minNeedsOmega).
6. **Pilot UI: DONE** (Doctrines.tsx list grouped by org with badges from
   /api/doctrines/check; FitPage shows status, missing skills with training
   time and queue finish, items, EFT copy). Org names via ESI
   /universe/names/ (services/orgNames.ts, cached a day). Original brief:
   **Pilot UI**: doctrine list with can-fly / min-only / missing badges per fit;
   fit page listing missing skills and total training time; ship renders from
   images.evetech.net (already allowed in the CSP).

Possible later: multiple characters per account (nexum has an owners table and
add-character flow), Discord notifications, a public read-only share link.
