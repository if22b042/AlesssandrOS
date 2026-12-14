# CIS scrape: ECTS and absences

How AlessandrOS reads the FH Technikum Wien CIS (CIS4, FH-Complete). **Follow this process again whenever CIS changes or something else is needed from it.** Code: `src/main/cis/`.

## Process (always the same)

1. **The user signs in; Claude never types a password.** Open CIS in Claude in Chrome (or the Browser pane), let the user sign in themselves (CIS asks through a browser sign-in popup, not a page form).
2. **Find the page in the UI**, then **find the JSON behind it**: CIS4 is a single-page app, so every screen calls a JSON API. Use `read_network_requests` on the page (filter `/api/frontend` for core CIS, `Api/` for extensions), then read the page's JS factory files (`/public/<build>/js/api/factory/*.js`, `/public/<build>/extensions/<ext>/js/api/factory/*.js`) for the endpoint list.
3. **Probe the shape, not the data.** Run `fetch(...)` in the page and print only field names and types. Names, ids, grades and absences stay out of the transcript, docs and tests.
4. **Scrape the JSON with the session cookie**, not the HTML. Tests use synthetic responses only.
5. **Update this file** with the endpoint, parameters and shape.

## Where things are

| Need | Where | Endpoint (all behind the session cookie) |
| :-- | :-- | :-- |
| Who am I (ids the other calls need) | Anwesenheiten extension | `POST /cis.php/extensions/FHC-Core-Anwesenheiten/api/ProfilApi/getProfileViewData` → `data.retval[0].student_uid`, `.person_id` |
| **Absences** (attendance % per course, current semester) | Dashboard "Anwesenheiten" tile, `/cis.php/extensions/FHC-Core-Anwesenheiten` | `GET .../api/ProfilApi/getAllAnwQuotasForLvaByUID?uid=<uid>&person_id=<id>` → `data[]: {bezeichnung, lehrveranstaltung_id, anwesenheit}` (percent), `meta.$aktuellesSem.studiensemester_kurzbz` |
| **Sessions per course** (present / excused / absent) | same; the per-course URL `...Anwesenheiten/?stg_kz=..&sem=..&lvid=<lvId>&sem_kurzbz=..` is the lecturer-style entry and shows the same student list | `GET .../api/ProfilApi/getAllAnwByUID?uid=&person_id=` → `data[0].retval[]: {bezeichnung, lehrveranstaltung_id, student_status (anwesend / entschuldigt / abwesend), datum, von, bis, anwesenheit, dauer}`; counted per `lehrveranstaltung_id` |
| **Grading criteria + attendance rule** per course | `/cis.php/Cis/MyLv/Info/<semester>/<lvId>` | `GET /cis.php/components/Cis/Mylv/Info/<semester>/<lvId>` returns JSON (not HTML): `retval.lvinfo.English\|German[]: {header, subheader, body}`. Headers "Assessment Methods" / "Leistungsbeurteilung" (body: list of the parts of the grade, **no weights**) and "Attendance" / "Anwesenheit" (body: rule text, e.g. minimum 75 %). Also `retval.lektoren`, `koordinator`. |
| **ECTS** per course | Mein Studium → Meine LVs → course → Lehrveranstaltungsinformationen (`/cis.php/Cis/MyLv/Info/<semester>/<lvId>`) | `GET /cis.php/api/frontend/v1/Lehre/LV/<semester>/<lvId>` → `data.ects` (string, e.g. `"2.00"`); also `data.lvnote`, `data.znote` (course grade, not used yet) |
| My courses (LV ids) | `/cis.php/Cis/MyLv` | the attendance call above already lists them; the MyLv cards also link each course's Moodle id |
| Exams / average grade | MyLv page | `GET /cis.php/api/frontend/v1/Lehre/Pruefungen/<lvId>`, `GET .../Lehre/semesterAverageGrade/<semester>` (not used yet) |

## Sign-in (not verified live, see below)

`GET https://cis.technikum-wien.at/cis/index_login.php?login=1` is the login entry. In a browser it opens a sign-in popup, which points at HTTP Basic auth. `cisLogin` sends the user name and the Moodle password (same account) once as a Basic header, keeps **only the session cookie** (encrypted, secret `cis.session`), and drops the password. If CIS starts no session this way, the sign-in fails with a calm message and the first real run is where to fix it.

## Rules

- Same password as Moodle: entered once in the app's sign-in; never stored, never logged.
- Never write personal values (uid, person id, names, grades, absences) into docs, tests or chat. Use made-up values.
- This data is the user's own uni data: it stays local and does not go to outside models.
- Expired session (redirect or 401/403): ask for a new sign-in, never retry with a stored password.

## Not done yet

- Grades (`lvnote`/`znote`), exam list, the individual sessions (date/time) and earlier semesters are known but not scraped. Weights of the grade parts are not in CIS (they sit in Moodle; see the Moodle grade fill).
- The sign-in step has only been checked against the browser flow, not run with real credentials by Claude (it never handles them).
