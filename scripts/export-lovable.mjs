// Exports ALL data from the old (Lovable) Supabase project, using an admin's session.
//
//   OLD_ACCESS_TOKEN=<access_token of an admin session> node scripts/export-lovable.mjs
//
// Get OLD_ACCESS_TOKEN by signing in as an admin on https://biumakerspace.lovable.app, then in
// DevTools: Application → Local Storage → key "sb-<ref>-auth-token" → copy "access_token"
// (valid ~1 hour). Writes scripts/export/lovable-export.json (gitignored: it holds personal data).
// Then run scripts/import-lovable.mjs against the new project.
//
// `exportAll` uses only fetch, so the same function can also run inside the old site's page.
import { mkdirSync, writeFileSync } from "node:fs";

export const OLD_SUPABASE_URL = "https://luxpdpnvsoomlhutoaaf.supabase.co";
// The old project's public anon key (it ships in the old site's JavaScript; not a secret).
export const OLD_ANON_KEY =
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Imx1eHBkcG52c29vbWxodXRvYWFmIiwicm9sZSI6ImFub24iLCJpYXQiOjE3Nzc0Nzg5OTQsImV4cCI6MjA5MzA1NDk5NH0.5WcR3RZ51KTKG32wTM3sBWpDgVGYSr-hn5NBUQdEU7s";
export const OLD_SITE = "https://biumakerspace.lovable.app";

/** Tables copied as-is (admins can read every row through RLS). Order doesn't matter here. */
export const TABLES = [
  "profiles", "user_roles",
  "item_sources", "catalog_items", "catalog_item_sources",
  "lend_requests", "lend_request_items", "lend_request_item_sources",
  "item_requests", "print_requests",
  "filament_colors", "email_templates", "wishlist_items",
  "blog_posts", "forum_questions", "forum_replies",
  "workshops", "workshop_meetings", "workshop_registrations",
];

// On the old site, workshop pictures were bundled with the app and chosen by `image_key`, and the
// Hanukkah notice was hard-coded for the robot workshop. The new schema stores both per workshop.
export const WORKSHOP_IMAGES = {
  robot: "/assets/workshop-walking-robot-IF1Dhynu.jpg",
  plant: "/assets/workshop-smart-plant-JzEgcpOZ.jpg",
};
export const WORKSHOP_NOTICES = { robot: "ב־7.12 לא יתקיים מפגש בשל חופשת חנוכה." };

export async function exportAll({ url = OLD_SUPABASE_URL, anonKey = OLD_ANON_KEY, accessToken, site = OLD_SITE, fetch = globalThis.fetch }) {
  const headers = { apikey: anonKey, Authorization: `Bearer ${accessToken}` };
  const get = async (path, init = {}) => {
    const res = await fetch(`${url}${path}`, { ...init, headers: { ...headers, ...init.headers } });
    const text = await res.text();
    if (!res.ok) throw new Error(`${path}: HTTP ${res.status} ${text.slice(0, 200)}`);
    return text ? JSON.parse(text) : null;
  };

  // Make sure this is an admin session: otherwise RLS silently returns only the caller's own rows.
  const me = await get("/auth/v1/user");
  const roles = await get(`/rest/v1/user_roles?select=role&user_id=eq.${me.id}`);
  if (!roles.some((r) => r.role === "admin")) throw new Error(`${me.email} is not an admin on the old site`);

  const tables = {};
  for (const table of TABLES) {
    const rows = [];
    for (let from = 0; ; from += 1000) {
      const page = await get(`/rest/v1/${table}?select=*&order=id`, { headers: { Range: `${from}-${from + 999}` } });
      rows.push(...page);
      if (page.length < 1000) break;
    }
    tables[table] = rows;
  }
  // lockers hides pin codes and occupant details from plain selects; the admin RPC returns all.
  tables.lockers = await get("/rest/v1/rpc/admin_list_lockers", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: "{}",
  });

  const stlUrls = await signStlFiles({ url, anonKey, accessToken, paths: tables.print_requests.map((r) => r.stl_file_path), fetch });

  const workshopImages = {};
  const workshopNotices = {};
  for (const w of tables.workshops) {
    if (WORKSHOP_IMAGES[w.image_key]) workshopImages[w.id] = site + WORKSHOP_IMAGES[w.image_key];
    if (WORKSHOP_NOTICES[w.image_key]) workshopNotices[w.id] = WORKSHOP_NOTICES[w.image_key];
  }

  return {
    exported_at: new Date().toISOString(),
    exported_by: me.email,
    old_url: url,
    tables,
    stl_urls: stlUrls,
    workshop_images: workshopImages,
    workshop_notices: workshopNotices,
  };
}

/** Private STL files: signed download links, valid 7 days (run the import within a week). */
export async function signStlFiles({ url = OLD_SUPABASE_URL, anonKey = OLD_ANON_KEY, accessToken, paths, fetch = globalThis.fetch }) {
  const stlUrls = {};
  for (const p of paths) {
    if (!p || p in stlUrls) continue;
    const res = await fetch(`${url}/storage/v1/object/sign/stl-files/${p.split("/").map(encodeURIComponent).join("/")}`, {
      method: "POST",
      headers: { apikey: anonKey, Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({ expiresIn: 7 * 24 * 3600 }),
    });
    stlUrls[p] = res.ok ? `${url}/storage/v1${(await res.json()).signedURL}` : null; // missing ones are reported by the import
  }
  return stlUrls;
}

if (typeof process !== "undefined" && import.meta.url === `file://${process.argv[1]}`) {
  const { OLD_ACCESS_TOKEN } = process.env;
  if (!OLD_ACCESS_TOKEN) {
    console.error("Set OLD_ACCESS_TOKEN (see the header comment).");
    process.exit(1);
  }
  const data = await exportAll({ accessToken: OLD_ACCESS_TOKEN });
  const out = new URL("./export/", import.meta.url);
  mkdirSync(out, { recursive: true });
  writeFileSync(new URL("lovable-export.json", out), JSON.stringify(data, null, 1));
  for (const [t, rows] of Object.entries(data.tables)) console.log(`${t}: ${rows.length}`);
  const missing = Object.values(data.stl_urls).filter((u) => !u).length;
  console.log(`\nSaved scripts/export/lovable-export.json${missing ? ` (${missing} STL files could not be signed)` : ""}.`);
}
