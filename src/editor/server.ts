// The local photo editor's file side: reads the place folders and content files into an editor
// state, applies a saved plan (add / remove / move / reorder / alt text) and publishes. Only the
// dev-only routes under src/app/admin/ import this; it is never part of a production build.
import crypto from "node:crypto";
import { execFile, spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { fitColumns, keepColumns } from "@/app/photography/balance";

const ROOT = process.cwd();
const IMAGES = path.join(ROOT, "public/assets/images");
const PORTFOLIO = path.join(IMAGES, "portfolio");
const OPTIMIZED = path.join(IMAGES, "optimized");
const FRAMES = path.join(PORTFOLIO, "photography");
const CONTENT = path.join(ROOT, "src/content");
const ALT_FILE = path.join(CONTENT, "photo-alt.json");
const ORDER_FILE = path.join(CONTENT, "photo-order.json");
const FILTERS_FILE = path.join(CONTENT, "photo-filters.json");
const ALIASES_FILE = path.join(CONTENT, "photo-aliases.json");
const PHOTOGRAPHY_TS = path.join(CONTENT, "photography.ts");
/** Removed photos' originals go here (outside the repo), never to the trash. */
export const REMOVED_DIR = path.resolve(ROOT, "..", "removed-photos");
const NOT_PLACES = new Set(["cartography", "photography"]);
const byName = new Intl.Collator("en", { numeric: true }).compare;
const slugOf = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

export type EditorPhoto = {
  /** The id the site uses: photoN.jpg for the original frames, "Folder/file.jpg" otherwise. */
  id: string;
  folder: string;
  file: string;
  /** The photoN.jpg this file is served as, if it's one of the original frames. */
  frame: string | null;
  alt: string;
  src: string;
  width: number;
  height: number;
};

/** The photos in All and in each filter, and the column (L or R) of each one in the same lists. */
export type Order = {
  all: string[];
  tabs: Record<string, string[]>;
  columns: { all: string; tabs: Record<string, string> };
};

/**
 * A filter: its folder and the name shown for it. One added in the editor is `isNew` until it's
 * saved: its `folder` is then only a stand-in id, and saving creates the real folder.
 */
export type FilterEntry = { folder: string; name: string; isNew?: true };

export type EditorState = {
  /** The filters as the site groups them (places, then the rest), every folder exactly once. */
  filters: FilterEntry[][];
  photos: EditorPhoto[];
  order: Order;
};

export type PlanPhoto = { ref: string; folder: string; alt: string; upload?: number };
export type Plan = { photos: PlanPhoto[]; order: Order; filters: FilterEntry[][] };

export class EditorError extends Error {}

const readJson = <T>(file: string): T => JSON.parse(fs.readFileSync(file, "utf8")) as T;
const writeJson = (file: string, data: unknown) => fs.writeFileSync(file, JSON.stringify(data, null, 2) + "\n");
const isJpeg = (file: string) => /\.jpe?g$/i.test(file);

// photography.ts: the original frames' alt text.
const FRAME_ALT = /(file: "(photo\d+\.jpg)",\s*\n\s*alt: )("(?:[^"\\]|\\.)*")/g;

function frameAlts() {
  const alts = new Map<string, string>();
  for (const m of fs.readFileSync(PHOTOGRAPHY_TS, "utf8").matchAll(FRAME_ALT)) alts.set(m[2], JSON.parse(m[3]));
  return alts;
}

/** The filters as saved, with any folder that isn't listed added to the places, and gone ones dropped. */
function readFilters(folders: string[]): FilterEntry[][] {
  const saved = readJson<{ groups: FilterEntry[][] }>(FILTERS_FILE).groups;
  const listed = new Set(saved.flat().map((e) => e.folder));
  const extra = folders.filter((f) => !listed.has(f)).map((f) => ({ folder: f, name: f }));
  const groups = saved.map((g, i) => (i === 0 ? [...g, ...extra] : g)).map((g) => g.filter((e) => folders.includes(e.folder)));
  while (groups.length < 2) groups.push([]);
  return groups;
}

/** The filter's URL value (?place=…); keep in step with slugOf in photo-browser.ts. */
const urlName = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

function placeFolders() {
  return fs
    .readdirSync(PORTFOLIO)
    .filter((name) => !NOT_PLACES.has(name) && fs.statSync(path.join(PORTFOLIO, name)).isDirectory())
    .sort(byName);
}

/**
 * The folder for a new filter, named after it: plain letters, numbers, spaces and hyphens only, and
 * not one whose name or optimized/places/ slug is taken (a renamed filter keeps its old folder).
 */
function newFolderName(name: string, taken: Iterable<string>) {
  const slugs = new Set([...taken, ...NOT_PLACES].map(slugOf));
  const base = name
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^A-Za-z0-9 -]+/g, " ")
    .replace(/\s+/g, " ")
    .replace(/^[ -]+|[ -]+$/g, "");
  let folder = base;
  for (let n = 2; slugs.has(slugOf(folder)) || fs.existsSync(path.join(PORTFOLIO, folder)); n++) folder = `${base}-${n}`;
  return folder;
}

const folderFiles = (folder: string) =>
  fs.readdirSync(path.join(PORTFOLIO, folder)).filter((f) => !f.startsWith(".") && isJpeg(f)).sort(byName);

function arrange<T extends { id: string }>(items: T[], ids: readonly string[] = []) {
  const byId = new Map(items.map((p) => [p.id, p]));
  const used = new Set<string>();
  const out: T[] = [];
  for (const id of ids) {
    const item = byId.get(id);
    if (item && !used.has(id)) {
      out.push(item);
      used.add(id);
    }
  }
  for (const item of items) if (!used.has(item.id)) out.push(item);
  return out;
}

// Image sizes, after EXIF rotation, cached by path and modification time.
const sizeCache = new Map<string, { width: number; height: number }>();
async function displaySize(file: string) {
  const key = `${file}:${fs.statSync(file).mtimeMs}`;
  const hit = sizeCache.get(key);
  if (hit) return hit;
  const meta = await sharp(file).metadata();
  const turned = (meta.orientation ?? 1) >= 5;
  const size = { width: (turned ? meta.height : meta.width) ?? 1, height: (turned ? meta.width : meta.height) ?? 1 };
  sizeCache.set(key, size);
  return size;
}

/** The image the editor shows: the optimized copy the site serves, else the original. */
function previewSource(folder: string, file: string, frame: string | null) {
  if (frame) return path.join(OPTIMIZED, "photography", frame);
  const optimized = path.join(OPTIMIZED, "places", slugOf(folder), file.replace(/\.jpeg$/i, ".jpg"));
  return fs.existsSync(optimized) ? optimized : path.join(PORTFOLIO, folder, file);
}

export async function readState(): Promise<EditorState> {
  const aliases = readJson<Record<string, string>>(ALIASES_FILE);
  const alts = readJson<Record<string, string>>(ALT_FILE);
  const saved = readJson<Partial<Order>>(ORDER_FILE);
  const frames = new Set(fs.readdirSync(FRAMES).filter((f) => /^photo\d+\.jpg$/.test(f)));
  const fAlts = frameAlts();
  const folders = placeFolders();

  const filters = readFilters(folders);
  const ordered = filters.flat().map((e) => e.folder);

  const photos: EditorPhoto[] = [];
  for (const folder of ordered) {
    for (const file of folderFiles(folder)) {
      const key = `${folder}/${file}`;
      const frame = aliases[key] ?? (frames.has(file) ? file : null);
      const source = previewSource(folder, file, frame);
      const { width, height } = await displaySize(source);
      const rel = path.relative(IMAGES, source);
      photos.push({
        id: frame ?? key,
        folder,
        file,
        frame,
        alt: (frame ? fAlts.get(frame) : alts[key]) ?? "",
        src: `/admin/api/preview?p=${encodeURIComponent(rel)}&v=${Math.round(fs.statSync(source).mtimeMs)}`,
        width,
        height,
      });
    }
  }

  const listOf = (own: EditorPhoto[], ids: string[] = [], columns = "") => {
    const list = arrange(own, ids);
    const there = new Set(list.map((p) => p.id));
    return { ids: list.map((p) => p.id), columns: fitColumns(list, keepColumns(ids, columns, (id) => there.has(id))) };
  };
  const all = listOf(photos, saved.all, saved.columns?.all);
  const order: Order = { all: all.ids, tabs: {}, columns: { all: all.columns, tabs: {} } };
  for (const folder of ordered) {
    const own = photos.filter((p) => p.folder === folder);
    const list = listOf(own, saved.tabs?.[folder], saved.columns?.tabs[folder]);
    order.tabs[folder] = list.ids;
    order.columns.tabs[folder] = list.columns;
  }
  return { filters, photos, order };
}

// ---------- Preview images ----------

const CACHE = path.join(ROOT, "node_modules/.cache/photo-editor");

/** A 1200px-wide JPEG of an image under public/assets/images, cached on disk. */
export async function preview(rel: string): Promise<Buffer> {
  const file = path.resolve(IMAGES, rel);
  if (!file.startsWith(IMAGES + path.sep) || !fs.existsSync(file)) throw new EditorError("No such image");
  const stat = fs.statSync(file);
  const name = crypto.createHash("sha1").update(`${rel}:${stat.mtimeMs}:${stat.size}`).digest("hex");
  const cached = path.join(CACHE, `${name}.jpg`);
  if (fs.existsSync(cached)) return fs.readFileSync(cached);
  const out = await sharp(file)
    .rotate()
    .resize({ width: 1200, height: 1200, fit: "inside", withoutEnlargement: true })
    .jpeg({ quality: 80 })
    .toBuffer();
  fs.mkdirSync(CACHE, { recursive: true });
  fs.writeFileSync(cached, out);
  return out;
}

// ---------- Saving ----------

function uniqueName(dir: string, file: string) {
  const ext = path.extname(file);
  const base = file.slice(0, -ext.length);
  let name = file;
  for (let n = 2; fs.existsSync(path.join(dir, name)); n++) name = `${base}-${n}${ext}`;
  return name;
}

/** A safe .jpg name for an upload that can't be mistaken for an original photoN frame. */
function uploadName(original: string) {
  const base = path
    .basename(original)
    .replace(/\.[^.]+$/, "")
    .replace(/[^A-Za-z0-9._-]+/g, "-")
    .replace(/^[-.]+|-+$/g, "");
  const safe = base || "photo";
  return `${/^photo\d+$/i.test(safe) ? `new-${safe}` : safe}.jpg`;
}

const sha = (data: Buffer) => crypto.createHash("sha256").update(data).digest("hex");

/** Run a command in the project, collecting its output. Rejects with the output on failure. */
function run(cmd: string, args: string[], env: Record<string, string> = {}) {
  return new Promise<string>((resolve, reject) => {
    const child = spawn(cmd, args, { cwd: ROOT, env: { ...process.env, ...env } });
    let out = "";
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (out += d));
    child.on("error", (e) => reject(new EditorError(`${cmd}: ${e.message}`)));
    child.on("close", (code) => (code === 0 ? resolve(out) : reject(new EditorError(out.trim().split("\n").slice(-25).join("\n")))));
  });
}

export async function save(submitted: Plan, uploads: { name: string; data: Buffer }[]): Promise<{ state: EditorState; log: string[] }> {
  const state = await readState();
  const current = new Map(state.photos.map((p) => [p.id, p]));
  const folders = new Set(state.filters.flat().map((e) => e.folder));
  const log: string[] = [];

  // Check everything before touching a file.
  const entries = (submitted.filters ?? []).flat();
  const kept = entries.filter((e) => !e.isNew);
  if (kept.length !== folders.size || kept.some((e) => !folders.has(e.folder)) || new Set(entries.map((e) => e.folder)).size !== entries.length) {
    throw new EditorError("The filter list doesn't match the place folders. Reload the editor and try again.");
  }
  const seenUrl = new Map<string, string>();
  for (const e of entries) {
    const name = e.name.trim();
    if (!name) throw new EditorError("A filter name can't be empty");
    if (name.length > 30) throw new EditorError(`"${name}" is too long for a filter name (30 characters at most)`);
    const url = urlName(name);
    if (!url) throw new EditorError(`"${name}" needs at least one letter or number`);
    if (url === "all") throw new EditorError(`"${name}" is already the link that shows every photo`);
    if (seenUrl.has(url)) throw new EditorError(`"${name}" and "${seenUrl.get(url)}" are too alike to tell apart in a link`);
    seenUrl.set(url, name);
  }

  // Give each new filter its real folder name, and use that in place of its stand-in id throughout.
  const created = new Map<string, string>();
  for (const e of entries) if (e.isNew) created.set(e.folder, newFolderName(e.name, [...folders, ...created.values()]));
  const real = (folder: string) => created.get(folder) ?? folder;
  const plan: Plan = {
    photos: submitted.photos.map((p) => ({ ...p, folder: real(p.folder) })),
    order: {
      all: submitted.order.all,
      tabs: Object.fromEntries(Object.entries(submitted.order.tabs).map(([folder, ids]) => [real(folder), ids])),
      columns: {
        all: submitted.order.columns?.all ?? "",
        tabs: Object.fromEntries(Object.entries(submitted.order.columns?.tabs ?? {}).map(([folder, c]) => [real(folder), c])),
      },
    },
    filters: submitted.filters.map((g) => g.map((e) => ({ folder: real(e.folder), name: e.name.trim() }))),
  };
  const existing = [...folders];
  for (const folder of created.values()) folders.add(folder);

  if (![plan.order.columns.all, ...Object.values(plan.order.columns.tabs)].every((c) => /^[LR]*$/.test(c))) {
    throw new EditorError("The columns don't make sense. Reload the editor and try again.");
  }

  const refs = new Set<string>();
  for (const p of plan.photos) {
    if (refs.has(p.ref)) throw new EditorError(`${p.ref} is in the plan twice`);
    refs.add(p.ref);
    if (!folders.has(p.folder)) throw new EditorError(`There's no ${p.folder} folder`);
    if (!p.alt.trim()) throw new EditorError("Every photo needs alt text before saving");
    if (p.upload === undefined ? !current.has(p.ref) : !uploads[p.upload]) throw new EditorError(`Unknown photo ${p.ref}`);
  }

  // Read the uploads: keep JPEGs byte for byte, convert anything else sharp can read to JPEG.
  const known = new Map<string, string>();
  for (const folder of existing) {
    for (const file of folderFiles(folder)) known.set(sha(fs.readFileSync(path.join(PORTFOLIO, folder, file))), `${folder}/${file}`);
  }
  const prepared = new Map<number, Buffer>();
  for (const p of plan.photos) {
    if (p.upload === undefined) continue;
    const { name, data } = uploads[p.upload];
    let meta;
    try {
      meta = await sharp(data).metadata();
    } catch {
      throw new EditorError(`Couldn't read ${name}. Export it as a JPEG and try again.`);
    }
    const jpeg = meta.format === "jpeg" ? data : await sharp(data).rotate().jpeg({ quality: 92 }).toBuffer();
    const twin = known.get(sha(jpeg));
    if (twin) throw new EditorError(`${name} is already on the site (${twin})`);
    known.set(sha(jpeg), name);
    prepared.set(p.upload, jpeg);
  }

  const aliases = readJson<Record<string, string>>(ALIASES_FILE);
  const alts = readJson<Record<string, string>>(ALT_FILE);
  const frameAltEdits = new Map<string, string>();
  const finalId = new Map<string, string>();

  // New filters: a folder each, with a .gitkeep so git carries it while it has no photos.
  for (const folder of created.values()) {
    fs.mkdirSync(path.join(PORTFOLIO, folder));
    fs.writeFileSync(path.join(PORTFOLIO, folder, ".gitkeep"), "");
    log.push(`Added the filter ${folder}`);
  }

  // Removed: the original goes to REMOVED_DIR.
  for (const photo of state.photos) {
    if (refs.has(photo.id)) continue;
    const key = `${photo.folder}/${photo.file}`;
    const dir = path.join(REMOVED_DIR, photo.folder);
    fs.mkdirSync(dir, { recursive: true });
    const dest = uniqueName(dir, photo.file);
    fs.renameSync(path.join(PORTFOLIO, photo.folder, photo.file), path.join(dir, dest));
    delete aliases[key];
    delete alts[key];
    log.push(`Removed ${key} (original moved to removed-photos/${photo.folder}/${dest})`);
  }

  for (const p of plan.photos) {
    if (p.upload !== undefined) {
      const dir = path.join(PORTFOLIO, p.folder);
      const file = uniqueName(dir, uploadName(uploads[p.upload].name));
      fs.writeFileSync(path.join(dir, file), prepared.get(p.upload)!);
      const key = `${p.folder}/${file}`;
      alts[key] = p.alt.trim();
      finalId.set(p.ref, key);
      log.push(`Added ${key}`);
      continue;
    }
    const photo = current.get(p.ref)!;
    let key = `${photo.folder}/${photo.file}`;
    if (p.folder !== photo.folder) {
      const dir = path.join(PORTFOLIO, p.folder);
      const file = uniqueName(dir, photo.file);
      fs.renameSync(path.join(PORTFOLIO, photo.folder, photo.file), path.join(dir, file));
      const moved = `${p.folder}/${file}`;
      if (aliases[key]) {
        aliases[moved] = aliases[key];
        delete aliases[key];
      }
      if (key in alts) {
        alts[moved] = alts[key];
        delete alts[key];
      }
      log.push(`Moved ${key} to ${p.folder}`);
      key = moved;
    }
    if (photo.frame) {
      if (p.alt.trim() !== photo.alt) frameAltEdits.set(photo.frame, p.alt.trim());
      finalId.set(p.ref, photo.frame);
    } else {
      if (alts[key] !== p.alt.trim()) log.push(`Alt text for ${key}`);
      alts[key] = p.alt.trim();
      finalId.set(p.ref, key);
    }
  }

  writeJson(ALIASES_FILE, aliases);
  writeJson(ALT_FILE, alts);
  if (frameAltEdits.size) {
    const src = fs.readFileSync(PHOTOGRAPHY_TS, "utf8").replace(FRAME_ALT, (all, lead, frame) =>
      frameAltEdits.has(frame) ? `${lead}${JSON.stringify(frameAltEdits.get(frame))}` : all,
    );
    fs.writeFileSync(PHOTOGRAPHY_TS, src);
    for (const frame of frameAltEdits.keys()) log.push(`Alt text for ${frame}`);
  }

  const ids = (refs: string[]) => refs.flatMap((r) => finalId.get(r) ?? []);
  const columnsOf = (refs: string[], columns = "") => keepColumns(refs, columns, (r) => finalId.has(r));
  const tabs: Record<string, string[]> = {};
  const tabColumns: Record<string, string> = {};
  // Keep the file's existing key order (new folders at the end), so reordering the filters
  // doesn't rewrite photo-order.json.
  const savedKeys = Object.keys(readJson<Partial<Order>>(ORDER_FILE).tabs ?? {}).filter((f) => folders.has(f));
  for (const folder of [...savedKeys, ...[...folders].filter((f) => !savedKeys.includes(f))]) {
    const list = plan.order.tabs[folder] ?? [];
    tabs[folder] = ids(list);
    tabColumns[folder] = columnsOf(list, plan.order.columns.tabs[folder]);
  }
  const columns = { all: columnsOf(plan.order.all, plan.order.columns.all), tabs: tabColumns };
  writeJson(ORDER_FILE, { all: ids(plan.order.all), tabs, columns });

  const filters = plan.filters;
  const before = readJson<{ groups: FilterEntry[][] }>(FILTERS_FILE).groups;
  if (JSON.stringify(before) !== JSON.stringify(filters)) {
    // Keep the file's one-filter-per-line layout.
    const lines = filters.map((g) => `    [${g.length ? `\n${g.map((e) => `      ${JSON.stringify(e)}`).join(",\n")}\n    ` : ""}]`);
    fs.writeFileSync(FILTERS_FILE, `{\n  "groups": [\n${lines.join(",\n")}\n  ]\n}\n`);
    log.push("Filters added, renamed or reordered");
  }

  // Compress new photos and regenerate places.generated.ts.
  await run(process.execPath, ["scripts/optimize-images.mjs"]);

  // Drop compressed copies that no photo uses any more (removed or moved photos).
  const expected = new Set<string>();
  const freshAliases = readJson<Record<string, string>>(ALIASES_FILE);
  const frameNames = new Set(fs.readdirSync(FRAMES));
  for (const folder of placeFolders()) {
    for (const file of folderFiles(folder)) {
      if (freshAliases[`${folder}/${file}`] || frameNames.has(file)) continue;
      expected.add(path.join(slugOf(folder), file.replace(/\.jpeg$/i, ".jpg")));
    }
  }
  const placesDir = path.join(OPTIMIZED, "places");
  for (const slug of fs.existsSync(placesDir) ? fs.readdirSync(placesDir) : []) {
    const dir = path.join(placesDir, slug);
    if (!fs.statSync(dir).isDirectory()) continue;
    for (const file of fs.readdirSync(dir).filter(isJpeg)) {
      if (!expected.has(path.join(slug, file))) fs.unlinkSync(path.join(dir, file));
    }
  }

  return { state: await readState(), log };
}

// ---------- Publishing ----------

function git(args: string[]) {
  return new Promise<string>((resolve, reject) =>
    execFile("git", args, { cwd: ROOT, maxBuffer: 1 << 24 }, (err, stdout, stderr) =>
      err ? reject(new EditorError(`git ${args[0]}: ${(stderr || err.message).trim()}`)) : resolve(stdout),
    ),
  );
}

const CONTENT_FILES = ["photo-order.json", "photo-filters.json", "photo-alt.json", "photo-aliases.json", "photography.ts", "places.generated.ts"].map(
  (f) => `src/content/${f}`,
);

function editorPaths() {
  return [
    ...placeFolders().map((f) => `public/assets/images/portfolio/${f}`),
    "public/assets/images/optimized/places",
    ...CONTENT_FILES,
  ];
}

/** Uncommitted changes, split into the editor's and anything else. */
async function changes() {
  const status = await git(["status", "--porcelain", "-uall"]);
  const paths = editorPaths();
  const mine: string[] = [];
  const other: string[] = [];
  for (const line of status.split("\n").filter(Boolean)) {
    const file = line.slice(3).replace(/^"|"$/g, "").split(" -> ").pop()!;
    if (file === "CLAUDE.md") continue; // the local project notes, never committed
    (paths.some((p) => file === p || file.startsWith(`${p}/`)) ? mine : other).push(file);
  }
  return { mine, other };
}

export async function publishStatus() {
  const branch = (await git(["rev-parse", "--abbrev-ref", "HEAD"])).trim();
  const { mine, other } = await changes();
  return { branch, changed: mine.length, other };
}

function commitMessage(nameStatus: string, orderChanged: boolean, altChanged: boolean, filtersChanged: boolean) {
  const added = new Map<string, number>();
  const removed = new Map<string, number>();
  const moved = new Map<string, number>();
  const bump = (m: Map<string, number>, k: string) => m.set(k, (m.get(k) ?? 0) + 1);
  for (const line of nameStatus.split("\n").filter(Boolean)) {
    const [status, a, b] = line.split("\t");
    if (!isJpeg(b ?? a)) continue; // a new filter's .gitkeep
    const folder = (p: string) => p.split("/")[4];
    if (status === "A") bump(added, folder(a));
    else if (status === "D") bump(removed, folder(a));
    else if (status.startsWith("R")) bump(moved, folder(b));
  }
  const n = (k: number) => (k === 1 ? "1 photo" : `${k} photos`);
  const parts = [
    ...[...added].map(([f, k]) => `add ${n(k)} to ${f}`),
    ...[...removed].map(([f, k]) => `remove ${n(k)} from ${f}`),
    ...[...moved].map(([f, k]) => `move ${n(k)} to ${f}`),
  ];
  if (orderChanged) parts.push("reorder");
  if (filtersChanged) parts.push("update the filters");
  if (altChanged && !added.size) parts.push("edit alt text");
  const summary = parts.join(", ") || "update";
  return `Photography: ${summary[0].toLowerCase()}${summary.slice(1)}\n\nMade with the local photo editor (/admin).`;
}

/** Build the site to check it, then commit the editor's changes to main and push (Vercel deploys). */
export async function publish(): Promise<{ sha: string; message: string }> {
  const branch = (await git(["rev-parse", "--abbrev-ref", "HEAD"])).trim();
  if (branch !== "main") throw new EditorError(`Publishing goes from main, and this copy is on "${branch}". Switch to main first.`);
  const { mine, other } = await changes();
  if (other.length) {
    throw new EditorError(`There are other uncommitted changes, so nothing was published:\n${other.slice(0, 10).join("\n")}`);
  }

  await git(["fetch", "-q", "origin", "main"]);
  const behind = Number((await git(["rev-list", "--count", "HEAD..origin/main"])).trim());
  if (behind) throw new EditorError("GitHub has newer changes than this copy. Pull them first (git pull), then publish.");

  // A commit from an earlier publish whose push failed: just push it.
  if (!mine.length) {
    const ahead = Number((await git(["rev-list", "--count", "origin/main..HEAD"])).trim());
    if (!ahead) throw new EditorError("Nothing to publish: everything saved is already live.");
    await push();
    const last = (await git(["log", "-1", "--format=%h%n%s"])).trim().split("\n");
    return { sha: last[0], message: last[1] };
  }

  // The same check Vercel will run, in a separate folder so the dev server keeps running.
  // A fresh folder each time, named .nosync so iCloud (the Desktop syncs) never makes "file 2" copies
  // in it; tsconfig.publish.json keeps the dev server's .next out of the type-check.
  fs.rmSync(path.join(ROOT, ".next-publish.nosync"), { recursive: true, force: true });
  await run(path.join(ROOT, "node_modules/.bin/next"), ["build", "--turbopack"], {
    NEXT_DIST_DIR: ".next-publish.nosync",
    NEXT_TSCONFIG: "tsconfig.publish.json",
    NODE_ENV: "production",
  });

  await git(["add", "-A", "--", ...editorPaths()]);
  const nameStatus = await git(["diff", "--cached", "--name-status", "-M", "--", "public/assets/images/portfolio"]);
  const contentDiff = await git(["diff", "--cached", "--name-only", "--", ...CONTENT_FILES]);
  const message = commitMessage(
    nameStatus,
    contentDiff.includes("photo-order.json"),
    contentDiff.includes("photo-alt.json") || contentDiff.includes("photography.ts"),
    contentDiff.includes("photo-filters.json"),
  );
  await git(["commit", "-q", "-m", message]);
  await push();
  const sha = (await git(["rev-parse", "--short", "HEAD"])).trim();
  return { sha, message: message.split("\n")[0] };
}

async function push() {
  try {
    // HTTP/1.1: large photo pushes over HTTP/2 have failed with "bad record mac".
    await git(["-c", "http.version=HTTP/1.1", "push", "-q", "origin", "main"]);
  } catch (e) {
    throw new EditorError(`Saved as a commit, but the push to GitHub failed. Press Publish again to retry.\n${(e as Error).message}`);
  }
}
