// Imports scripts/export/lovable-export.json (from export-lovable.mjs) into the NEW Supabase project.
//
//   SUPABASE_URL=https://<new-ref>.supabase.co \
//   SUPABASE_SECRET_KEY=<new project's secret key, sb_secret_…> \
//   node scripts/import-lovable.mjs [--dry-run]
//
// Run locally only: the secret key bypasses all permissions and must never be committed.
//
// What it does, in order:
//   1. Accounts. Auth users can't be exported, so each old profile with an email gets a new
//      account with that (confirmed) email. When that person signs in with Google, Supabase links
//      the Google identity to this account by email, and they see their old requests, locker and
//      workshop registrations. Existing accounts with the same email are reused, not duplicated.
//   2. Every table, with old user ids rewritten to the new ones, keeping the old row ids and
//      timestamps. Stock figures are recomputed by the database's own triggers.
//   3. Files: catalog and blog images and the workshop pictures are copied into the new public
//      buckets; STL files are copied into the private bucket under the user's new folder.
//
// Safe to re-run (everything is upserted by id); rows deleted on the old site since a previous
// run are not deleted here.
import { createClient } from "@supabase/supabase-js";
import { existsSync, readFileSync } from "node:fs";

const DRY = process.argv.includes("--dry-run");
const { SUPABASE_URL, SUPABASE_SECRET_KEY } = process.env;
if (!SUPABASE_URL || !SUPABASE_SECRET_KEY) {
  console.error("Set SUPABASE_URL and SUPABASE_SECRET_KEY (see the header comment).");
  process.exit(1);
}
const FILE = new URL("./export/lovable-export.json", import.meta.url);
if (!existsSync(FILE)) {
  console.error("Missing scripts/export/lovable-export.json; run export-lovable.mjs first.");
  process.exit(1);
}
const exp = JSON.parse(readFileSync(FILE, "utf8"));
const T = exp.tables;
const db = createClient(SUPABASE_URL, SUPABASE_SECRET_KEY, { auth: { persistSession: false, autoRefreshToken: false } });

// Columns of the new schema (src/integrations/supabase/types.ts). Old columns not listed here are
// dropped and reported, so schema drift on the old site is visible.
const COLUMNS = {
  profiles: ["id", "email", "full_name", "phone", "created_at"],
  item_sources: ["id", "name", "description", "is_active", "sort_order", "created_at", "updated_at"],
  catalog_items: ["id", "name", "description", "image_url", "category", "created_at", "quantity_total", "quantity_available"],
  catalog_item_sources: ["id", "item_id", "source_id", "quantity", "created_at", "updated_at"],
  lend_requests: ["id", "user_id", "requester_name", "requester_email", "requester_phone", "notes", "status", "delivered_at", "returned_at", "admin_notes", "created_at", "updated_at"],
  lend_request_items: ["id", "request_id", "item_id", "quantity"],
  lend_request_item_sources: ["id", "lend_request_item_id", "source_id", "quantity", "created_at"],
  item_requests: ["id", "user_id", "requester_name", "requester_email", "requester_phone", "item_name", "description", "reference_link", "status", "admin_notes", "created_at", "updated_at"],
  print_requests: ["id", "user_id", "requester_name", "requester_email", "requester_phone", "purpose", "filament_color", "stl_file_path", "stl_file_name", "status", "admin_notes", "created_at", "updated_at"],
  filament_colors: ["id", "name", "hex", "is_active", "sort_order", "created_at", "updated_at"],
  email_templates: ["key", "label", "subject", "body"],
  wishlist_items: ["id", "name", "description", "link", "created_by", "estimated_cost", "quantity_pref", "created_at", "updated_at"],
  lockers: ["id", "number", "label", "occupied_by", "occupant_name", "occupant_email", "pin_code", "occupied_at", "created_at", "updated_at"],
  blog_posts: ["id", "user_id", "author_name", "title", "slug", "content", "cover_image_url", "created_at", "updated_at"],
  forum_questions: ["id", "user_id", "author_name", "title", "body", "created_at", "updated_at"],
  forum_replies: ["id", "question_id", "user_id", "author_name", "body", "created_at"],
  workshops: ["id", "title", "description", "image_url", "notice", "is_published", "sort_order", "created_at"],
  workshop_meetings: ["id", "workshop_id", "title", "starts_at", "capacity", "is_cancelled", "created_at"],
  workshop_registrations: ["id", "meeting_id", "user_id", "created_at"],
};
// Old columns we knowingly replace or that the database fills in itself.
const IGNORED = {
  catalog_items: ["general_category", "archived_at"],
  workshops: ["image_key"],
  email_templates: ["id", "created_at", "updated_at"],
};

const warnings = [];
const summary = [];
const warn = (msg) => warnings.push(msg);
const log = (...a) => console.log(DRY ? "[dry-run]" : "", ...a);
const check = ({ error }, what) => { if (error) throw new Error(`${what}: ${error.message}`); };

const dropped = {};
function pick(table, row) {
  const cols = COLUMNS[table];
  for (const k of Object.keys(row)) {
    if (!cols.includes(k) && !(IGNORED[table] ?? []).includes(k)) (dropped[table] ??= new Set()).add(k);
  }
  return Object.fromEntries(cols.filter((c) => c in row).map((c) => [c, row[c]]));
}

async function upsert(table, rows, options = {}) {
  summary.push([table, rows.length]);
  log(`${table}: ${rows.length}`);
  if (DRY || !rows.length) return;
  for (let i = 0; i < rows.length; i += 500) {
    check(await db.from(table).upsert(rows.slice(i, i + 500), options), table);
  }
}

// ---------------------------------------------------------------------------------------------
// 1. Accounts
// ---------------------------------------------------------------------------------------------
const existing = new Map(); // email -> new user id
for (let page = 1; ; page++) {
  const { data, error } = await db.auth.admin.listUsers({ page, perPage: 1000 });
  if (error) throw new Error(`listUsers: ${error.message}`);
  for (const u of data.users) if (u.email) existing.set(u.email.toLowerCase(), u.id);
  if (data.users.length < 1000) break;
}

const userId = new Map(); // old user id -> new user id
let created = 0;
for (const p of T.profiles) {
  const email = p.email?.trim().toLowerCase();
  if (!email) { warn(`profile ${p.id} (${p.full_name ?? "no name"}) has no email; its rows are skipped`); continue; }
  let id = existing.get(email);
  if (!id) {
    created++;
    if (DRY) id = `new-user-for-${email}`;
    else {
      const { data, error } = await db.auth.admin.createUser({
        email, email_confirm: true, user_metadata: { full_name: p.full_name ?? undefined },
      });
      if (error) throw new Error(`createUser ${email}: ${error.message}`);
      id = data.user.id;
    }
    existing.set(email, id);
  }
  userId.set(p.id, id);
}
log(`accounts: ${T.profiles.length} old profiles → ${created} created, ${T.profiles.length - created} already existed`);

// Profiles exist already (created by the on_auth_user_created trigger). Keep what's filled in on
// the new site, fill gaps from the old one, keep the earliest join date.
const newIds = [...new Set(userId.values())].filter((id) => !id.startsWith("new-user-for-"));
const current = new Map();
for (let i = 0; i < newIds.length; i += 200) {
  const { data, error } = await db.from("profiles").select("id, full_name, phone, created_at").in("id", newIds.slice(i, i + 200));
  if (error) throw new Error(`profiles: ${error.message}`);
  for (const r of data) current.set(r.id, r);
}
// Two old profiles with the same email collapse into one account: keep the older profile.
const profileByNewId = new Map();
for (const p of [...T.profiles].sort((a, b) => a.created_at.localeCompare(b.created_at))) {
  if (userId.has(p.id) && !profileByNewId.has(userId.get(p.id))) profileByNewId.set(userId.get(p.id), p);
}
await upsert("profiles", [...profileByNewId.values()].map((p) => {
  const id = userId.get(p.id);
  const now = current.get(id);
  return {
    ...pick("profiles", p),
    id,
    full_name: now?.full_name || p.full_name,
    phone: now?.phone || p.phone,
    created_at: now && now.created_at < p.created_at ? now.created_at : p.created_at,
  };
}));
await upsert("user_roles",
  T.user_roles.filter((r) => r.role === "admin" && userId.has(r.user_id)).map((r) => ({ user_id: userId.get(r.user_id), role: "admin" })),
  { onConflict: "user_id,role", ignoreDuplicates: true });

/** Maps user_id-like columns; returns null when the old user couldn't be matched. */
function mapUsers(table, rows, columns, { required = true } = {}) {
  const out = [];
  for (const row of rows) {
    const r = pick(table, row);
    let ok = true;
    for (const c of columns) {
      if (r[c] == null) continue;
      const id = userId.get(r[c]);
      if (id) r[c] = id;
      else if (required) { ok = false; warn(`${table} ${row.id}: user ${r[c]} has no account; row skipped`); }
      else r[c] = null;
    }
    if (ok) out.push(r);
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Files
// ---------------------------------------------------------------------------------------------
async function download(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return { body: await res.arrayBuffer(), contentType: res.headers.get("content-type") ?? "application/octet-stream" };
}
async function copyFile(url, bucket, path, { contentType } = {}) {
  if (DRY) return path;
  const file = await download(url);
  check(await db.storage.from(bucket).upload(path, file.body, { contentType: contentType ?? file.contentType, upsert: true }), `upload ${bucket}/${path}`);
  return path;
}
const publicUrl = (bucket, path) => db.storage.from(bucket).getPublicUrl(path).data.publicUrl;
/** Copies an image from the old project's public bucket; external URLs are kept as they are. */
async function copyPublicImage(url, bucket, remapFolder = false) {
  const marker = `/storage/v1/object/public/${bucket}/`;
  const i = url?.indexOf(marker) ?? -1;
  if (!url || i === -1 || url.startsWith(SUPABASE_URL)) return url;
  let path = decodeURIComponent(url.slice(i + marker.length).split("?")[0]);
  if (remapFolder) {
    const [first, ...rest] = path.split("/");
    if (userId.has(first)) path = [userId.get(first), ...rest].join("/");
  }
  try {
    await copyFile(url, bucket, path);
    return publicUrl(bucket, path);
  } catch (e) {
    warn(`image ${url}: ${e.message}; kept the old link`);
    return url;
  }
}

// ---------------------------------------------------------------------------------------------
// 2. Catalog and inventory
// ---------------------------------------------------------------------------------------------
// Reuse same-named sources that exist already (e.g. the seeded default "כללי").
const { data: newSources, error: srcErr } = await db.from("item_sources").select("id, name");
if (srcErr) throw srcErr;
const sourceByName = new Map(newSources.map((s) => [s.name.trim().toLowerCase(), s.id]));
const sourceId = new Map();
const sourceRows = [];
for (const s of T.item_sources) {
  const same = sourceByName.get(s.name.trim().toLowerCase());
  sourceId.set(s.id, same ?? s.id);
  if (!same || same === s.id) sourceRows.push(pick("item_sources", s));
}
await upsert("item_sources", sourceRows);

const items = [];
for (const it of T.catalog_items) {
  items.push({
    ...pick("catalog_items", it),
    image_url: await copyPublicImage(it.image_url, "catalog-images"),
    category: it.category ?? "other",
    // The sync triggers recompute both from per-source stock and open loans below.
    quantity_total: 0,
    quantity_available: 0,
  });
}
await upsert("catalog_items", items);
// Stock lives per storage location here. Old items that never got a location (stock was typed in
// before locations existed) would otherwise drop to 0, so put their shelf stock in the default one.
const defaultSource = sourceByName.get("כללי") ?? sourceRows[0]?.id ?? newSources[0]?.id;
const located = new Set(T.catalog_item_sources.map((r) => r.item_id));
const unlocated = T.catalog_items.filter((it) => !located.has(it.id) && it.quantity_available > 0);
for (const it of unlocated) warn(`catalog item "${it.name}": ${it.quantity_available} units had no storage location; put in "כללי"`);
await upsert("catalog_item_sources",
  T.catalog_item_sources.map((r) => ({ ...pick("catalog_item_sources", r), source_id: sourceId.get(r.source_id) ?? r.source_id })),
  { onConflict: "item_id,source_id" });
// Separate call: rows in one bulk upsert must have the same columns (missing ones become NULL).
await upsert("catalog_item_sources",
  unlocated.map((it) => ({ item_id: it.id, source_id: defaultSource, quantity: it.quantity_available })),
  { onConflict: "item_id,source_id" });

// ---------------------------------------------------------------------------------------------
// 3. Loans, item requests, prints
// ---------------------------------------------------------------------------------------------
const loans = mapUsers("lend_requests", T.lend_requests, ["user_id"]);
const loanIds = new Set(loans.map((r) => r.id));
await upsert("lend_requests", loans);
const loanItems = T.lend_request_items.filter((r) => loanIds.has(r.request_id)).map((r) => pick("lend_request_items", r));
const loanItemIds = new Set(loanItems.map((r) => r.id));
await upsert("lend_request_items", loanItems);
await upsert("lend_request_item_sources",
  T.lend_request_item_sources.filter((r) => loanItemIds.has(r.lend_request_item_id))
    .map((r) => ({ ...pick("lend_request_item_sources", r), source_id: sourceId.get(r.source_id) ?? r.source_id })));

await upsert("item_requests", mapUsers("item_requests", T.item_requests, ["user_id"]));

const prints = mapUsers("print_requests", T.print_requests, ["user_id"]);
let stlCopied = 0;
for (const r of prints) {
  const oldPath = r.stl_file_path;
  const [, ...rest] = oldPath.split("/");
  const newPath = [r.user_id, ...rest].join("/"); // users may only read their own folder
  const url = exp.stl_urls[oldPath];
  if (!url) { warn(`print ${r.id}: STL file ${oldPath} wasn't exported; request kept without it`); continue; }
  try {
    await copyFile(url, "stl-files", newPath, { contentType: "model/stl" });
    r.stl_file_path = newPath;
    stlCopied++;
  } catch (e) {
    warn(`print ${r.id}: STL ${oldPath}: ${e.message} (signed links expire 7 days after the export)`);
  }
}
await upsert("print_requests", prints);
log(`STL files: ${stlCopied} copied`);

// ---------------------------------------------------------------------------------------------
// 4. Admin lookups
// ---------------------------------------------------------------------------------------------
// The old project's filament colors replace the seeded defaults.
const colors = T.filament_colors.map((c) => pick("filament_colors", c));
if (colors.length && !DRY) {
  check(await db.from("filament_colors").delete().not("id", "in", `(${colors.map((c) => c.id).join(",")})`), "filament_colors cleanup");
}
await upsert("filament_colors", colors);
await upsert("email_templates", T.email_templates.map((t) => pick("email_templates", t)), { onConflict: "key" });
await upsert("wishlist_items", mapUsers("wishlist_items", T.wishlist_items, ["created_by"], { required: false })
  .map((w) => ({ ...w, link: /^https?:\/\/\S+$/i.test(w.link ?? "") ? w.link : null })));

// ---------------------------------------------------------------------------------------------
// 5. Lockers
// ---------------------------------------------------------------------------------------------
const lockers = mapUsers("lockers", T.lockers, ["occupied_by"], { required: false });
for (const [i, l] of lockers.entries()) {
  if (T.lockers[i].occupied_by && !l.occupied_by) {
    warn(`locker ${l.number}: holder ${T.lockers[i].occupant_email ?? "?"} has no account; locker imported as free`);
    Object.assign(l, { occupant_name: null, occupant_email: null, pin_code: null, occupied_at: null });
  }
}
await upsert("lockers", lockers, { onConflict: "number" });

// ---------------------------------------------------------------------------------------------
// 6. Blog and forum
// ---------------------------------------------------------------------------------------------
const posts = mapUsers("blog_posts", T.blog_posts, ["user_id"]);
for (const p of posts) p.cover_image_url = await copyPublicImage(p.cover_image_url, "blog-images", true);
await upsert("blog_posts", posts);
const questions = mapUsers("forum_questions", T.forum_questions, ["user_id"]);
const questionIds = new Set(questions.map((q) => q.id));
await upsert("forum_questions", questions);
await upsert("forum_replies", mapUsers("forum_replies", T.forum_replies, ["user_id"]).filter((r) => questionIds.has(r.question_id)));

// ---------------------------------------------------------------------------------------------
// 7. Workshops
// ---------------------------------------------------------------------------------------------
const workshops = [];
for (const w of T.workshops) {
  let image_url = null;
  const src = exp.workshop_images?.[w.id];
  if (src) {
    const path = `workshops/${w.id}.${src.split(".").pop()}`;
    try { await copyFile(src, "catalog-images", path); image_url = publicUrl("catalog-images", path); }
    catch (e) { warn(`workshop ${w.title}: picture ${src}: ${e.message}`); }
  }
  workshops.push({ ...pick("workshops", w), image_url, notice: exp.workshop_notices?.[w.id] ?? null });
}
await upsert("workshops", workshops);
await upsert("workshop_meetings", T.workshop_meetings.map((m) => pick("workshop_meetings", m)));
await upsert("workshop_registrations", mapUsers("workshop_registrations", T.workshop_registrations, ["user_id"]),
  { onConflict: "meeting_id,user_id", ignoreDuplicates: true });

// ---------------------------------------------------------------------------------------------
// Report
// ---------------------------------------------------------------------------------------------
for (const [table, cols] of Object.entries(dropped)) warn(`${table}: old columns not in the new schema, not copied: ${[...cols].join(", ")}`);
if (warnings.length) {
  console.log(`\n${warnings.length} warning(s):`);
  for (const w of warnings) console.log(`  - ${w}`);
}
if (!DRY) {
  console.log("\nCounts in the new project now:");
  for (const table of [...new Set(summary.map(([t]) => t))]) {
    const { count, error } = await db.from(table).select("*", { count: "exact", head: true });
    const exported = (T[table] ?? []).length;
    console.log(`  ${table.padEnd(26)} ${String(error ? "?" : count).padStart(5)}   (old site: ${exported})`);
  }
  const { data } = await db.from("catalog_items").select("quantity_available, quantity_total");
  const shelf = (data ?? []).reduce((s, r) => s + r.quantity_available, 0);
  const total = (data ?? []).reduce((s, r) => s + r.quantity_total, 0);
  console.log(`\nDone. ${data?.length ?? 0} items: ${shelf} units on the shelf, ${total - shelf} out on loan.`);
} else {
  console.log("\nDry run: nothing was written. Run again without --dry-run to import.");
}
