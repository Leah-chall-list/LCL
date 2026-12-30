# Welcome to the Geometry Dash Shitty List template!

# FAQ

---

### Website FAQ

Can I use the Shitty List template?

- Sure. Credits to the shitty list are embedded onto this template so keep that in.

The website isn't loading! What can I do?

- Since no webhost is perfect, downtime is expected. You can either wait till the
  website is back online or you can do some behind the scene stuff and run it
  locally.

---

### Usage FAQ

How do I add levels to the list?

- Use one of the provided template json files and modify the details to fill in the details
  accordingly. If there are any errors, the site will not load, or you will get a pop up
  saying which level isn't loading.

How do I add records to the list?

- Again, use one of the given templates, and modify the details accordingly. For mobile
  records, you can add the code `mobile: true` within the braces. Make sure there are no
  excess or missing commas, or the website might not load properly.

How do I edit a level's position history?

- Edit that level's JSON file in `data/` (for example, `data/sunburnt.json`) and add a
  `positionHistory` array.
- Each entry has a `date` (`YYYY-MM-DD`), `change`, `newPosition`, and `reason`. The
  `change`, `newPosition`, and `reason` values are displayed as written; `newPosition`
  can be a number or text such as `"-"`.
- Entries display in the order they appear in the array. An optional `type` can be
  `"added"`, `"legacy"`, `"returned"`, or `"moved"` to color the row. Omit it for the
  default row style.
- For movement rows, keep `type` as `"moved"` and use `"↑ 1"` or `"↓ 1"` in `change`;
  upward moves display green and downward moves display red.
- Save and deploy the level file to publish your changes. The `sunburnt.json` and
  `godword.json` files demonstrate the format.

How do I customize the Packs tab?

- Each pack has its own JSON file in `data/packs/`, with a `Name` and a `Levels` array
  containing names of level JSON files in `data/` (without the `.json` extension).
  For example: `{ "Name": "My Pack", "Levels": ["Flurb"] }` loads `data/Flurb.json`.
- Add the pack file's name (without `.json`) to the right tier's `packs` array in
  `data/packs/_list.json`. Set each tier's `name` and header `color` there too.
- `_list.json` is just the tier index; it is not displayed as a pack.
- Completed levels are saved in the visitor's browser and are not part of the JSON file.

How do I run the site with accounts?

- Install Node.js 20 or newer, then run `npm install` and `npm start` from the repository folder.
- Copy `.env.example` to `.env` and configure `APP_URL`, `SMTP_HOST`, `SMTP_PORT`,
  `SMTP_USER`, `SMTP_PASS`, and `SMTP_FROM` with your mail provider's settings. Keep `.env`
  private and never commit it.
- Open `http://localhost:3000`. Accounts use a name, email, and password. New recovery emails
  must be verified; existing users can add and verify one in the account panel.
- Passwords are stored as salted scrypt hashes. Account sessions use HTTP-only cookies.
- Password reset links expire after 30 minutes; email verification links expire after 24 hours.
- Email addresses are private to the account. Reset requests do not disclose whether an address
  is registered. Accounts without a verified email cannot be recovered.
- The SQLite database is created in `.runtime/` by default. For deployment, use HTTPS and
  configure a persistent disk with `DATABASE_PATH`.
- If your host runs behind a trusted reverse proxy and needs client IP rate limiting, set
  `TRUST_PROXY=1` only when that proxy overwrites forwarded IP headers.
- Profiles use the account name to match users in level record JSON. A matching 100% record
  automatically marks that level complete in Packs; manual pack checks remain browser-local.

How do I host the frontend on Cloudflare Pages with the account server elsewhere?

- Keep the Express server running on its existing Node.js host. Cloudflare Pages serves the
  frontend; it does not run `server.js`.
- Deploy this repository as a Pages project with the repository root as the project root and
  `.` as the build output directory. No build command is needed for the current static frontend.
- In the Pages project settings, add a `BACKEND_URL` variable containing only the HTTPS origin of
  the account server, for example `https://accounts.example.com` (no path).
- The Pages Function at `functions/api/[[path]].js` forwards `/api/*` requests to that origin.
  It validates the browser origin before forwarding so the account server's same-origin check
  remains enabled.
- Set `APP_URL` on the account server to the public frontend URL so email verification and password
  reset links return to the Pages site. Keep the backend's production HTTPS and email settings
  configured as described above.

What are some common reasons for the website not loading?

- The most common cause is missing commas and inverted commas, or extra commas at the end of
  the last lines within list entries. A good way to find the error-causing lines can be found
  by using `Inspect Element` and going to the `Console` tab.

---

## More Coming Soon!

## Repo Maintainers:

- Prometheus
- Emonadeo
