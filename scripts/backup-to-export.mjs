// Turns a database backup of the old (Lovable) project into scripts/export/lovable-export.json,
// the same file export-lovable.mjs writes, for import-lovable.mjs.
//
//   node scripts/backup-to-export.mjs <backup file (.backup, or the .zip it came in)>
//   OLD_ACCESS_TOKEN=<admin access_token> node scripts/backup-to-export.mjs <backup>   # + STL files
//
// The backup is a pg_dump "custom format" archive. This reads it directly (no pg_restore needed,
// whatever its version) and takes the public tables' rows. Needs Node 22.15+ for zstd.
//
// A backup holds file *names* but not file contents. Catalog images and workshop pictures are
// public, so the import downloads them from the old project. STL files are private: set
// OLD_ACCESS_TOKEN (see export-lovable.mjs) to add 7-day download links for them, otherwise the
// print requests are imported without their files.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import zlib from "node:zlib";
import { OLD_SUPABASE_URL, OLD_SITE, TABLES, WORKSHOP_IMAGES, WORKSHOP_NOTICES, signStlFiles } from "./export-lovable.mjs";

/** Minimal reader for pg_dump custom-format archives, versions 1.12 to 1.16. */
export function readDump(buf) {
  let pos = 0;
  const byte = () => buf[pos++];
  if (buf.subarray(0, 5).toString() !== "PGDMP") throw new Error("not a pg_dump custom-format file");
  pos = 5;
  const [vmaj, vmin] = [byte(), byte()]; byte();
  const intSize = byte(), offSize = byte(); byte(); // format
  const version = vmaj * 100 + vmin;
  if (version < 112 || version > 116) throw new Error(`unsupported archive version 1.${vmin}`);
  const int = () => {
    const neg = byte();
    let v = 0;
    for (let i = 0; i < intSize; i++) v += byte() * 2 ** (8 * i);
    return neg ? -v : v;
  };
  const str = () => {
    const n = int();
    if (n < 0) return null;
    const s = buf.subarray(pos, pos + n).toString("utf8");
    pos += n;
    return s;
  };
  const compression = version >= 115 ? byte() : int() !== 0 ? 1 : 0; // 0 none, 1 gzip, 2 lz4, 3 zstd
  for (let i = 0; i < 7; i++) int(); // timestamp
  str(); str(); str(); // database name, server version, pg_dump version

  const toc = new Map();
  for (let n = int(); n > 0; n--) {
    const e = { dumpId: int() };
    int(); str(); str(); // hadDumper, tableoid, oid
    e.tag = str(); e.desc = str(); int(); // section
    e.defn = str(); str(); e.copy = str(); e.namespace = str(); str(); // drop, tablespace
    if (version >= 114) str(); // table access method
    if (version >= 116) int(); // relkind
    str(); str(); // owner, with oids
    while (str() !== null); // dependencies
    pos += 1 + offSize; // data offset
    toc.set(e.dumpId, e);
  }

  const data = new Map(); // dumpId -> decompressed COPY text
  while (pos < buf.length) {
    const type = byte();
    const id = int();
    const chunks = [];
    for (let n = int(); n !== 0; n = int()) { chunks.push(buf.subarray(pos, pos + n)); pos += n; }
    let raw = Buffer.concat(chunks);
    if (compression === 1) raw = zlib.inflateSync(raw);
    else if (compression === 3) {
      if (!zlib.zstdDecompressSync) throw new Error("this backup is zstd-compressed; use Node 22.15 or newer");
      raw = zlib.zstdDecompressSync(raw);
    } else if (compression !== 0) throw new Error(`unsupported compression ${compression}`);
    if (type === 1) data.set(id, raw.toString("utf8"));
  }
  return { toc: [...toc.values()], data };
}

const ESC = { b: "\b", f: "\f", n: "\n", r: "\r", t: "\t", v: "\v" };
function unescape(field) {
  if (field === "\\N") return null;
  return field.replace(/\\(x[0-9a-fA-F]{1,2}|[0-7]{1,3}|.)/g, (_, e) =>
    e[0] === "x" ? String.fromCharCode(parseInt(e.slice(1), 16))
    : /^[0-7]/.test(e) ? String.fromCharCode(parseInt(e, 8))
    : ESC[e] ?? e);
}

/** Column name -> type, from the CREATE TABLE statement. */
function columnTypes(defn) {
  const body = defn.slice(defn.indexOf("(") + 1, defn.lastIndexOf(")"));
  const types = {};
  for (const line of body.split("\n")) {
    const m = line.trim().match(/^"?([a-z_][a-z0-9_]*)"? ([a-z_.]+(?: with(?:out)? time zone)?)/i);
    if (m && m[1].toUpperCase() !== "CONSTRAINT") types[m[1]] = m[2].toLowerCase();
  }
  return types;
}

// Values shaped like the REST API returns them, so both export paths produce the same file.
function convert(value, type = "text") {
  if (value === null) return null;
  if (/^(integer|smallint|bigint|numeric|real|double)/.test(type)) return Number(value);
  if (type === "boolean") return value === "t";
  if (type === "json" || type === "jsonb") return JSON.parse(value);
  if (type.startsWith("timestamp")) return value.replace(" ", "T").replace(/([+-]\d\d)$/, "$1:00");
  return value;
}

export function tablesFromDump(buf, schema = "public") {
  const { toc, data } = readDump(buf);
  const defs = new Map(toc.filter((e) => e.desc === "TABLE" && e.namespace === schema).map((e) => [e.tag, columnTypes(e.defn)]));
  const tables = {};
  for (const e of toc) {
    if (e.desc !== "TABLE DATA" || e.namespace !== schema) continue;
    const cols = e.copy.slice(e.copy.indexOf("(") + 1, e.copy.indexOf(")")).split(",").map((c) => c.trim().replace(/"/g, ""));
    const types = defs.get(e.tag) ?? {};
    const rows = [];
    for (const line of (data.get(e.dumpId) ?? "").split("\n")) {
      if (line === "" || line === "\\.") continue;
      const fields = line.split("\t").map(unescape);
      rows.push(Object.fromEntries(cols.map((c, i) => [c, convert(fields[i], types[c])])));
    }
    tables[e.tag] = rows;
  }
  return tables;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const file = process.argv[2];
  if (!file) {
    console.error("Usage: node scripts/backup-to-export.mjs <backup file or .zip>");
    process.exit(1);
  }
  const buf = file.endsWith(".zip") ? execFileSync("unzip", ["-p", file], { maxBuffer: 1 << 30 }) : readFileSync(file);
  const all = tablesFromDump(buf);
  const tables = Object.fromEntries([...TABLES, "lockers"].map((t) => [t, all[t] ?? []]));

  const workshopImages = {};
  const workshopNotices = {};
  for (const w of tables.workshops) {
    if (WORKSHOP_IMAGES[w.image_key]) workshopImages[w.id] = OLD_SITE + WORKSHOP_IMAGES[w.image_key];
    if (WORKSHOP_NOTICES[w.image_key]) workshopNotices[w.id] = WORKSHOP_NOTICES[w.image_key];
  }
  const stlUrls = process.env.OLD_ACCESS_TOKEN
    ? await signStlFiles({ accessToken: process.env.OLD_ACCESS_TOKEN, paths: tables.print_requests.map((r) => r.stl_file_path) })
    : {};

  const out = new URL("./export/", import.meta.url);
  mkdirSync(out, { recursive: true });
  writeFileSync(new URL("lovable-export.json", out), JSON.stringify({
    exported_at: new Date().toISOString(),
    exported_from: `backup ${file}`,
    old_url: OLD_SUPABASE_URL,
    tables,
    stl_urls: stlUrls,
    workshop_images: workshopImages,
    workshop_notices: workshopNotices,
  }, null, 1));
  for (const [t, rows] of Object.entries(tables)) console.log(`${t.padEnd(26)} ${rows.length}`);
  const signed = Object.values(stlUrls).filter(Boolean).length;
  console.log(`\nSaved scripts/export/lovable-export.json. STL download links: ${signed}/${tables.print_requests.length}` +
    (process.env.OLD_ACCESS_TOKEN ? "" : " (set OLD_ACCESS_TOKEN to include the files)"));
}
