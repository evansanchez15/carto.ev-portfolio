"use client";
/* eslint-disable @next/next/no-img-element -- local editor previews, not site images */

// The local photo editor for /photography (dev only, at /admin). Shows the grid exactly as the site
// lays it out, for All and for each place, and lets you drag to reorder, drop photos in from Finder,
// remove photos, move them to another place and write their alt text. Save writes it all to the
// project; Publish checks the build, commits and pushes to main.
import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent, type ReactNode } from "react";
import { balance } from "@/app/photography/balance";
import styles from "@/app/photography/photography.module.css";
import { sidebarFont, sidebarNameFont } from "@/app/photography/sidebar-font";
import type { EditorPhoto, EditorState, Order } from "./server";

type Item = {
  ref: string;
  folder: string;
  alt: string;
  src: string;
  width: number;
  height: number;
  frame: string | null;
  file: string;
  upload?: File;
};
type Doc = { items: Record<string, Item>; order: Order };
type Mode = "layout" | "compact";

const ui = { fontFamily: "Helvetica, Arial, sans-serif" };
const API_HEADERS = { "x-photo-editor": "1" };

function fromState(state: EditorState): Doc {
  const items: Record<string, Item> = {};
  for (const p of state.photos as EditorPhoto[]) {
    items[p.id] = { ref: p.id, folder: p.folder, alt: p.alt, src: p.src, width: p.width, height: p.height, frame: p.frame, file: p.file };
  }
  return { items, order: state.order };
}

const same = (a: string[] = [], b: string[] = []) => a.length === b.length && a.every((x, i) => x === b[i]);

/** What changed between the saved doc and the edited one, in words. */
function describe(base: Doc, doc: Doc) {
  const added = Object.values(doc.items).filter((i) => i.upload);
  const removed = Object.keys(base.items).filter((r) => !doc.items[r]);
  const moved = Object.values(doc.items).filter((i) => base.items[i.ref] && base.items[i.ref].folder !== i.folder);
  const alts = Object.values(doc.items).filter((i) => base.items[i.ref] && base.items[i.ref].alt !== i.alt);
  const lists = ["all", ...Object.keys(doc.order.tabs)];
  const reordered = lists.filter((l) => {
    // Only photos that were there before and still are, in the same place: adding, removing or
    // moving a photo isn't a reorder.
    const keep = (ids: string[] = []) => ids.filter((r) => base.items[r] && doc.items[r]?.folder === base.items[r].folder);
    const a = l === "all" ? base.order.all : base.order.tabs[l];
    const b = l === "all" ? doc.order.all : doc.order.tabs[l];
    return !same(keep(a), keep(b));
  });
  const parts: string[] = [];
  const n = (k: number, word: string) => `${k} ${word}${k === 1 ? "" : "s"}`;
  if (added.length) parts.push(`${n(added.length, "photo")} added`);
  if (removed.length) parts.push(`${n(removed.length, "photo")} removed`);
  if (moved.length) parts.push(`${n(moved.length, "photo")} moved`);
  if (alts.length) parts.push(`${n(alts.length, "alt text")} edited`);
  if (reordered.length) parts.push(`order changed in ${reordered.map((l) => (l === "all" ? "All" : l)).join(", ")}`);
  return parts;
}

export default function PhotoEditor() {
  const [groups, setGroups] = useState<string[][]>([]);
  const [base, setBase] = useState<Doc | null>(null);
  const [doc, setDoc] = useState<Doc | null>(null);
  const [history, setHistory] = useState<Doc[]>([]);
  const [tab, setTab] = useState<string | null>(null);
  const [mode, setMode] = useState<Mode>("layout");
  const [dragging, setDragging] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const [overTab, setOverTab] = useState<string | null>(null);
  const [filesOver, setFilesOver] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [newRefs, setNewRefs] = useState<string[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [publishing, setPublishing] = useState<{ branch: string; changed: number; other: string[] } | null>(null);
  const uploadCount = useRef(0);
  const fileInput = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    const res = await fetch("/admin/api", { cache: "no-store" });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error);
    const state = data as EditorState;
    setGroups(state.groups);
    const d = fromState(state);
    setBase(d);
    setDoc(d);
    setHistory([]);
  }, []);

  useEffect(() => {
    load().catch((e) => setError(String(e.message ?? e)));
  }, [load]);

  const flash = (message: string) => {
    setToast(message);
    window.setTimeout(() => setToast((t) => (t === message ? null : t)), 4000);
  };

  const changes = useMemo(() => (base && doc ? describe(base, doc) : []), [base, doc]);
  const missingAlt = useMemo(() => (doc ? Object.values(doc.items).filter((i) => !i.alt.trim()) : []), [doc]);
  const dirty = changes.length > 0;

  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  /** Apply an edit, keeping the previous version for Undo. */
  const update = useCallback(
    (fn: (d: Doc) => Doc) => {
      if (!doc) return;
      setHistory((h) => [...h.slice(-49), doc]);
      setDoc(fn(doc));
    },
    [doc],
  );

  const undo = useCallback(() => {
    setHistory((h) => {
      if (!h.length) return h;
      setDoc(h[h.length - 1]);
      return h.slice(0, -1);
    });
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = (e.target as HTMLElement)?.closest?.("input, textarea, select");
      if ((e.metaKey || e.ctrlKey) && e.key === "z" && !e.shiftKey && !typing) {
        e.preventDefault();
        undo();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [undo]);

  if (error && !doc) return <Fatal message={error} />;
  if (!doc || !base) return <p className="p-10 text-[#666]" style={ui}>Loading photos…</p>;

  const folders = groups.flat();
  const listOf = (d: Doc, t: string | null) => (t ? d.order.tabs[t] ?? [] : d.order.all);
  const list = listOf(doc, tab).filter((r) => doc.items[r]);
  const items = list.map((r) => doc.items[r]);

  // ---------- Edits ----------

  const move = (ref: string, target: string) =>
    update((d) => {
      const ids = [...listOf(d, tab)];
      const from = ids.indexOf(ref);
      const to = ids.indexOf(target);
      if (from < 0 || to < 0 || from === to) return d;
      ids.splice(from, 1);
      ids.splice(to, 0, ref);
      return tab ? { ...d, order: { ...d.order, tabs: { ...d.order.tabs, [tab]: ids } } } : { ...d, order: { ...d.order, all: ids } };
    });

  const remove = (ref: string) => {
    const item = doc.items[ref];
    update((d) => {
      const rest = { ...d.items };
      delete rest[ref];
      const tabs = Object.fromEntries(Object.entries(d.order.tabs).map(([k, v]) => [k, v.filter((r) => r !== ref)]));
      return { items: rest, order: { all: d.order.all.filter((r) => r !== ref), tabs } };
    });
    flash(item.upload ? "Removed the new photo" : "Removed from the site (on Save). ⌘Z to undo");
  };

  const setPlace = (ref: string, folder: string) =>
    update((d) => {
      const item = d.items[ref];
      if (!item || item.folder === folder) return d;
      const tabs = { ...d.order.tabs };
      tabs[item.folder] = (tabs[item.folder] ?? []).filter((r) => r !== ref);
      tabs[folder] = [...(tabs[folder] ?? []), ref];
      return { items: { ...d.items, [ref]: { ...item, folder } }, order: { ...d.order, tabs } };
    });

  const setAlt = (ref: string, alt: string) =>
    update((d) => (d.items[ref] ? { ...d, items: { ...d.items, [ref]: { ...d.items[ref], alt } } } : d));

  /** Add photos from Finder, at `before` (a photo's ref) or at the end of what's shown. */
  const addFiles = async (files: File[], before: string | null) => {
    const images = files.filter((f) => /^image\//.test(f.type) || /\.(jpe?g|png|tiff?|webp)$/i.test(f.name));
    if (!images.length) {
      flash("Only image files can be added");
      return;
    }
    const folder = tab ?? folders[0];
    const added: Item[] = [];
    for (const file of images) {
      let width = 3;
      let height = 2;
      try {
        const bitmap = await createImageBitmap(file);
        width = bitmap.width;
        height = bitmap.height;
        bitmap.close();
      } catch {
        // Not previewable in the browser (e.g. HEIC); the server will say if it can't read it.
      }
      const ref = `upload:${uploadCount.current++}`;
      added.push({ ref, folder, alt: "", src: URL.createObjectURL(file), width, height, frame: null, file: file.name, upload: file });
    }
    const refs = added.map((a) => a.ref);
    update((d) => {
      const items = { ...d.items };
      for (const a of added) items[a.ref] = a;
      const insert = (ids: string[]) => {
        const at = before ? ids.indexOf(before) : -1;
        return at < 0 ? [...ids, ...refs] : [...ids.slice(0, at), ...refs, ...ids.slice(at)];
      };
      // Where it was dropped in the list on screen; at the end of the other list.
      const all = tab ? [...d.order.all, ...refs] : insert(d.order.all);
      const tabs = { ...d.order.tabs, [folder]: tab ? insert(d.order.tabs[folder] ?? []) : [...(d.order.tabs[folder] ?? []), ...refs] };
      return { items, order: { all, tabs } };
    });
    setNewRefs(refs);
  };

  // ---------- Save and publish ----------

  const saveAll = async () => {
    if (missingAlt.length) {
      setNewRefs(missingAlt.map((i) => i.ref));
      return;
    }
    setBusy(Object.values(doc.items).some((i) => i.upload) ? "Saving and compressing the new photos…" : "Saving…");
    try {
      const uploads: File[] = [];
      const photos = Object.values(doc.items).map((i) => {
        if (!i.upload) return { ref: i.ref, folder: i.folder, alt: i.alt };
        uploads.push(i.upload);
        return { ref: i.ref, folder: i.folder, alt: i.alt, upload: uploads.length - 1 };
      });
      const form = new FormData();
      form.set("plan", JSON.stringify({ photos, order: doc.order }));
      for (const file of uploads) form.append("upload", file, file.name);
      const res = await fetch("/admin/api", { method: "POST", body: form, headers: API_HEADERS });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      for (const i of Object.values(doc.items)) if (i.upload) URL.revokeObjectURL(i.src);
      const fresh = fromState(data.state);
      setGroups(data.state.groups);
      setBase(fresh);
      setDoc(fresh);
      setHistory([]);
      flash("Saved. Check it at /photography, then Publish when you're happy.");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const discard = () => {
    if (!window.confirm("Throw away the unsaved changes?")) return;
    for (const i of Object.values(doc.items)) if (i.upload) URL.revokeObjectURL(i.src);
    setDoc(base);
    setHistory([]);
  };

  const openPublish = async () => {
    try {
      const res = await fetch("/admin/api/publish", { cache: "no-store" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      setPublishing(data);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const publishNow = async () => {
    setPublishing(null);
    setBusy("Checking the site builds, then publishing… (about a minute)");
    try {
      const res = await fetch("/admin/api/publish", { method: "POST", headers: API_HEADERS });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      flash(`Published (${data.sha}). cartoev.com/photography updates in about 2 minutes.`);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  // ---------- Drag and drop ----------

  const hasFiles = (e: DragEvent) => Array.from(e.dataTransfer.types).includes("Files");

  const tileDrag = (ref: string) => ({
    draggable: true,
    onDragStart: (e: DragEvent) => {
      e.dataTransfer.setData("text/x-photo", ref);
      e.dataTransfer.effectAllowed = "move";
      setDragging(ref);
    },
    onDragEnd: () => {
      setDragging(null);
      setOver(null);
      setOverTab(null);
    },
    onDragOver: (e: DragEvent) => {
      if (!dragging && !hasFiles(e)) return;
      e.preventDefault();
      e.stopPropagation();
      setOver(ref);
    },
    onDragLeave: () => setOver((o) => (o === ref ? null : o)),
    onDrop: (e: DragEvent) => {
      e.preventDefault();
      e.stopPropagation();
      setOver(null);
      setFilesOver(false);
      if (dragging) move(dragging, ref);
      else if (e.dataTransfer.files.length) void addFiles(Array.from(e.dataTransfer.files), ref);
      setDragging(null);
    },
  });

  const gridDrop = {
    onDragOver: (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      setFilesOver(true);
    },
    onDragLeave: (e: DragEvent) => {
      if (!(e.currentTarget as HTMLElement).contains(e.relatedTarget as Node)) setFilesOver(false);
    },
    onDrop: (e: DragEvent) => {
      e.preventDefault();
      setFilesOver(false);
      if (e.dataTransfer.files.length) void addFiles(Array.from(e.dataTransfer.files), null);
    },
  };

  const tabDrop = (folder: string) => ({
    onDragOver: (e: DragEvent) => {
      if (!dragging || doc.items[dragging]?.folder === folder) return;
      e.preventDefault();
      setOverTab(folder);
    },
    onDragLeave: () => setOverTab((t) => (t === folder ? null : t)),
    onDrop: (e: DragEvent) => {
      e.preventDefault();
      if (dragging) {
        setPlace(dragging, folder);
        flash(`Moved to ${folder}`);
      }
      setOverTab(null);
      setDragging(null);
    },
  });

  // ---------- Rendering ----------

  const status = busy
    ? busy
    : missingAlt.length
      ? `${missingAlt.length} photo${missingAlt.length === 1 ? " needs" : "s need"} alt text`
      : dirty
        ? `Unsaved: ${changes.join(" · ")}`
        : "All changes saved";

  const tile = (item: Item, n: number, children: ReactNode) => (
    <div
      key={item.ref}
      {...tileDrag(item.ref)}
      className={`group relative cursor-grab active:cursor-grabbing ${dragging === item.ref ? "opacity-30" : ""}`}
    >
      {children}
      <span className="absolute left-2 top-2 rounded bg-black/60 px-1.5 py-0.5 text-[11px] text-white" style={ui}>
        {n}
      </span>
      {item.upload && (
        <span className="absolute left-2 top-8 rounded bg-[#C3CE9D] px-1.5 py-0.5 text-[10px] font-bold text-[#333]" style={ui}>
          NEW
        </span>
      )}
      {!item.alt.trim() && (
        <button
          onClick={() => setEditing(item.ref)}
          className="absolute bottom-2 left-2 rounded bg-[#B3261E] px-2 py-1 text-[11px] font-bold text-white"
          style={ui}
        >
          Needs alt text
        </button>
      )}
      <div className="absolute right-2 top-2 flex gap-1 opacity-0 transition-opacity group-hover:opacity-100">
        <button
          onClick={() => setEditing(item.ref)}
          className="rounded bg-white/90 px-2 py-1 text-[11px] font-bold text-[#333] shadow hover:bg-white"
          style={ui}
        >
          Edit
        </button>
        <button
          onClick={() => remove(item.ref)}
          aria-label="Remove photo"
          className="rounded bg-white/90 px-2 py-1 text-[11px] font-bold text-[#B3261E] shadow hover:bg-white"
          style={ui}
        >
          ✕
        </button>
      </div>
      {over === item.ref && dragging !== item.ref && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center border-4 border-[#9AA86A] bg-[#C3CE9D]/30">
          <span className="rounded bg-[#424242] px-3 py-1.5 text-[12px] font-bold text-white" style={ui}>
            {dragging ? `Move to #${n}` : `Add here (#${n})`}
          </span>
        </div>
      )}
    </div>
  );

  const columns = balance(items.map((item) => ({ item, image: { width: item.width, height: item.height } })));
  const numberOf = new Map(list.map((r, i) => [r, i + 1]));
  const linkText = "uppercase text-[12px] lg:text-[13px] tracking-[0.15em]";
  const editingItem = editing ? doc.items[editing] : null;

  return (
    <div className={`${styles.page} min-h-screen bg-[#F8F5EF] pt-[56px]`}>
      {/* Toolbar */}
      <header className="fixed inset-x-0 top-0 z-50 flex h-[56px] items-center gap-4 border-b border-[#E0DACE] bg-white px-4" style={ui}>
        <div className="flex items-baseline gap-2 whitespace-nowrap">
          <span className="text-[18px] text-[#424242]" style={{ fontFamily: 'var(--font-archivo-black), "Archivo Black", sans-serif', fontWeight: 900 }}>
            CARTO.EV
          </span>
          <span className="text-[13px] text-[#666]">Photo editor</span>
        </div>
        <p className={`min-w-0 flex-1 truncate text-[13px] ${missingAlt.length ? "text-[#B3261E]" : "text-[#555]"}`} title={status}>
          {status}
        </p>
        <div className="flex items-center gap-2 text-[13px]">
          <div className="flex rounded border border-[#CCC] p-0.5">
            {(["layout", "compact"] as const).map((m) => (
              <button key={m} onClick={() => setMode(m)} className={`rounded px-2.5 py-1 ${mode === m ? "bg-[#424242] text-white" : "text-[#444]"}`}>
                {m === "layout" ? "Layout" : "Compact"}
              </button>
            ))}
          </div>
          <button onClick={undo} disabled={!history.length || !!busy} className="rounded px-2.5 py-1.5 text-[#444] hover:bg-[#F0ECE4] disabled:opacity-40">
            Undo
          </button>
          <button onClick={() => fileInput.current?.click()} disabled={!!busy} className="rounded px-2.5 py-1.5 text-[#444] hover:bg-[#F0ECE4] disabled:opacity-40">
            Add photos
          </button>
          <a href="/photography" target="_blank" className="rounded px-2.5 py-1.5 text-[#444] hover:bg-[#F0ECE4]">
            View page ↗
          </a>
          <button onClick={discard} disabled={!dirty || !!busy} className="rounded px-2.5 py-1.5 text-[#444] hover:bg-[#F0ECE4] disabled:opacity-40">
            Discard
          </button>
          <button onClick={saveAll} disabled={!dirty || !!busy} className="rounded bg-[#424242] px-3.5 py-1.5 font-bold text-white hover:bg-[#333] disabled:opacity-40">
            Save
          </button>
          <button
            onClick={openPublish}
            disabled={dirty || !!busy}
            title={dirty ? "Save first" : "Put the saved changes live"}
            className="rounded border-2 border-[#9AA86A] px-3.5 py-1 font-bold text-[#3E4A1E] hover:bg-[#EEF1E1] disabled:opacity-40"
          >
            Publish
          </button>
        </div>
        <input
          ref={fileInput}
          type="file"
          accept="image/*"
          multiple
          hidden
          onChange={(e) => {
            if (e.target.files) void addFiles(Array.from(e.target.files), null);
            e.target.value = "";
          }}
        />
      </header>

      <div className={styles.browser}>
        {/* Sidebar, as on the site, with counts; drop a photo on a place to move it there. */}
        <aside className="sticky top-[76px] self-start px-[16px] text-center">
          <p className="pl-[0.05em] text-[24px] uppercase leading-none tracking-[0.05em] text-[#424242] lg:text-[32px]" style={sidebarNameFont}>
            Evan
            <br />
            Sanchez
          </p>
          <nav className="mt-[24px] flex flex-col gap-[4px]" style={sidebarFont}>
            <button onClick={() => setTab(null)} className={`${linkText} py-[3px] ${tab === null ? "text-[#424242] underline underline-offset-4" : "text-[#555] hover:text-[#424242]"}`}>
              All <span className="text-[#999]">{doc.order.all.length}</span>
            </button>
            {groups.map((group, g) => (
              <div key={g} className={`flex flex-col gap-[4px] ${g > 0 ? "mt-[12px]" : ""}`}>
                {group.map((folder) => {
                  const count = (doc.order.tabs[folder] ?? []).filter((r) => doc.items[r]).length;
                  return (
                    <button
                      key={folder}
                      onClick={() => setTab(folder)}
                      {...tabDrop(folder)}
                      className={`${linkText} rounded py-[3px] ${overTab === folder ? "bg-[#C3CE9D]/50" : ""} ${
                        tab === folder ? "text-[#424242] underline underline-offset-4" : "text-[#555] hover:text-[#424242]"
                      }`}
                    >
                      {folder} <span className="text-[#999]">{count}</span>
                    </button>
                  );
                })}
              </div>
            ))}
          </nav>
          <p className="mt-[28px] text-[11px] leading-snug text-[#888]" style={ui}>
            Drag a photo onto another to take its place. Drop it on a place above to move it there. Drag photos in from Finder to add them.
          </p>
        </aside>

        <div className={`${styles.photographyGridContainer} relative min-h-[60vh]`} {...gridDrop}>
          {!items.length && (
            <div className="flex h-[50vh] items-center justify-center border-2 border-dashed border-[#CFC8BA] text-center text-[14px] text-[#777]" style={ui}>
              <p>
                No photos in {tab ?? "the site"} yet. Drag photos here from Finder to add them.
                {tab && (
                  <>
                    <br />A place with no photos is hidden on the site.
                  </>
                )}
              </p>
            </div>
          )}

          {mode === "layout" ? (
            <div className={styles.photographyGrid}>
              {columns.map((column, c) => (
                <div key={c} className={styles.column}>
                  {column.map(({ photo: { item } }) => (
                    <div key={item.ref} className={styles.photoItem} style={{ order: numberOf.get(item.ref) }}>
                      {tile(
                        item,
                        numberOf.get(item.ref) ?? 0,
                        <img src={item.src} alt={item.alt} width={item.width} height={item.height} loading="lazy" draggable={false} className="block h-auto w-full" />,
                      )}
                    </div>
                  ))}
                </div>
              ))}
            </div>
          ) : (
            <div className="grid grid-cols-[repeat(auto-fill,minmax(150px,1fr))] gap-[8px]">
              {items.map((item, i) =>
                tile(
                  item,
                  i + 1,
                  <img src={item.src} alt={item.alt} loading="lazy" draggable={false} className="block aspect-square w-full object-cover" />,
                ),
              )}
            </div>
          )}

          {filesOver && (
            <div className="pointer-events-none fixed inset-0 z-40 flex items-center justify-center bg-[#C3CE9D]/25">
              <p className="rounded bg-[#424242] px-5 py-3 text-[15px] font-bold text-white" style={ui}>
                Drop on a photo to add before it, or anywhere to add at the end of {tab ?? "All"}
              </p>
            </div>
          )}
        </div>
      </div>

      {editingItem && (
        <EditDialog
          item={editingItem}
          folders={folders}
          onClose={() => setEditing(null)}
          onSave={(alt, folder) => {
            if (alt !== editingItem.alt) setAlt(editingItem.ref, alt);
            if (folder !== editingItem.folder) {
              // Two edits in a row: apply the place change to the doc that has the new alt.
              setDoc((d) => {
                if (!d) return d;
                const item = d.items[editingItem.ref];
                const tabs = { ...d.order.tabs };
                tabs[item.folder] = (tabs[item.folder] ?? []).filter((r) => r !== item.ref);
                tabs[folder] = [...(tabs[folder] ?? []), item.ref];
                return { items: { ...d.items, [item.ref]: { ...item, folder } }, order: { ...d.order, tabs } };
              });
            }
            setEditing(null);
          }}
        />
      )}

      {newRefs && (
        <NewPhotosDialog
          items={newRefs.flatMap((r) => doc.items[r] ?? [])}
          folders={folders}
          onClose={() => setNewRefs(null)}
          onChange={(ref, alt, folder) => {
            setDoc((d) => {
              if (!d?.items[ref]) return d;
              let next: Doc = { ...d, items: { ...d.items, [ref]: { ...d.items[ref], alt } } };
              const item = next.items[ref];
              if (folder !== item.folder) {
                const tabs = { ...next.order.tabs };
                tabs[item.folder] = (tabs[item.folder] ?? []).filter((r) => r !== ref);
                tabs[folder] = [...(tabs[folder] ?? []), ref];
                next = { items: { ...next.items, [ref]: { ...item, folder } }, order: { ...next.order, tabs } };
              }
              return next;
            });
          }}
        />
      )}

      {publishing && (
        <Modal onClose={() => setPublishing(null)}>
          <h2 className="text-[18px] font-bold tracking-[0.05em] text-[#333]">Publish to cartoev.com</h2>
          {publishing.other.length ? (
            <p className="mt-3 text-[14px] text-[#B3261E]">
              There are other uncommitted changes in the project, so publishing is blocked:
              <span className="mt-2 block whitespace-pre-wrap font-mono text-[12px]">{publishing.other.slice(0, 8).join("\n")}</span>
            </p>
          ) : publishing.branch !== "main" ? (
            <p className="mt-3 text-[14px] text-[#B3261E]">This copy is on the “{publishing.branch}” branch. Publishing goes from main.</p>
          ) : (
            <p className="mt-3 text-[14px] leading-relaxed text-[#555]">
              {publishing.changed ? `${publishing.changed} changed file${publishing.changed === 1 ? "" : "s"}. ` : ""}
              This builds the site to check it, then commits your saved changes and pushes them to GitHub. Vercel puts them live in about 2 minutes.
            </p>
          )}
          <div className="mt-6 flex justify-end gap-2 text-[14px]">
            <button onClick={() => setPublishing(null)} className="rounded px-4 py-2 text-[#444] hover:bg-[#F0ECE4]">
              Cancel
            </button>
            <button
              onClick={publishNow}
              disabled={!!publishing.other.length || publishing.branch !== "main"}
              className="rounded bg-[#424242] px-4 py-2 font-bold text-white hover:bg-[#333] disabled:opacity-40"
            >
              Publish
            </button>
          </div>
        </Modal>
      )}

      {error && (
        <Modal onClose={() => setError(null)}>
          <h2 className="text-[18px] font-bold text-[#B3261E]">That didn’t work</h2>
          <p className="mt-3 max-h-[50vh] overflow-auto whitespace-pre-wrap text-[13px] text-[#444]">{error}</p>
          <div className="mt-6 flex justify-end">
            <button onClick={() => setError(null)} className="rounded bg-[#424242] px-4 py-2 text-[14px] font-bold text-white">
              OK
            </button>
          </div>
        </Modal>
      )}

      {busy && <div className="fixed inset-0 z-[60] cursor-wait bg-white/40" />}

      {toast && (
        <div className="fixed bottom-6 left-1/2 z-[70] -translate-x-1/2 rounded bg-[#333] px-4 py-2.5 text-[13px] text-white shadow-lg" style={ui}>
          {toast}
        </div>
      )}
    </div>
  );
}

function Modal({ children, onClose }: { children: ReactNode; onClose: () => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-[80] flex items-center justify-center bg-black/50 p-4" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="max-h-[90vh] w-full max-w-[720px] overflow-auto rounded-lg bg-white p-6 shadow-2xl" style={ui}>
        {children}
      </div>
    </div>
  );
}

const ALT_HINT = "Describe what's in the photo, then end with the place, e.g. “…, Iceland”.";

function placeWarning(alt: string, from: string, to: string) {
  return from !== to && alt.trim().toLowerCase().endsWith(from.toLowerCase()) ? `The alt text still ends with “${from}”.` : null;
}

function EditDialog({ item, folders, onClose, onSave }: { item: Item; folders: string[]; onClose: () => void; onSave: (alt: string, folder: string) => void }) {
  const [alt, setAlt] = useState(item.alt);
  const [folder, setFolder] = useState(item.folder);
  const warning = placeWarning(alt, item.folder, folder);
  return (
    <Modal onClose={onClose}>
      <div className="flex gap-5">
        <img src={item.src} alt="" className="h-auto w-[240px] shrink-0 self-start rounded" />
        <div className="min-w-0 flex-1 text-[14px]">
          <p className="truncate text-[12px] text-[#888]">{item.upload ? item.file : `${item.folder}/${item.file}${item.frame ? ` (${item.frame})` : ""}`}</p>
          <label className="mt-3 block text-[12px] font-bold tracking-[0.05em] text-[#333]">PLACE</label>
          <select value={folder} onChange={(e) => setFolder(e.target.value)} className="mt-1 w-full rounded border border-[#CCC] px-2 py-1.5">
            {folders.map((f) => (
              <option key={f}>{f}</option>
            ))}
          </select>
          <label className="mt-4 block text-[12px] font-bold tracking-[0.05em] text-[#333]">ALT TEXT</label>
          <textarea value={alt} onChange={(e) => setAlt(e.target.value)} rows={5} autoFocus className="mt-1 w-full rounded border border-[#CCC] px-2 py-1.5 leading-snug" />
          <p className="mt-1 text-[12px] text-[#888]">{ALT_HINT}</p>
          {warning && <p className="mt-1 text-[12px] font-bold text-[#8A5A00]">{warning}</p>}
        </div>
      </div>
      <div className="mt-6 flex justify-end gap-2 text-[14px]">
        <button onClick={onClose} className="rounded px-4 py-2 text-[#444] hover:bg-[#F0ECE4]">
          Cancel
        </button>
        <button onClick={() => onSave(alt, folder)} className="rounded bg-[#424242] px-4 py-2 font-bold text-white hover:bg-[#333]">
          Done
        </button>
      </div>
    </Modal>
  );
}

function NewPhotosDialog({
  items,
  folders,
  onClose,
  onChange,
}: {
  items: Item[];
  folders: string[];
  onClose: () => void;
  onChange: (ref: string, alt: string, folder: string) => void;
}) {
  const missing = items.filter((i) => !i.alt.trim()).length;
  return (
    <Modal onClose={onClose}>
      <h2 className="text-[18px] font-bold tracking-[0.05em] text-[#333]">
        {items.some((i) => i.upload) ? "New photos" : "Photos that need alt text"}
      </h2>
      <p className="mt-1 text-[13px] text-[#777]">{ALT_HINT} You can save once every photo has alt text.</p>
      <div className="mt-4 flex flex-col gap-5">
        {items.map((item) => (
          <div key={item.ref} className="flex gap-4">
            <img src={item.src} alt="" className="h-auto w-[160px] shrink-0 self-start rounded" />
            <div className="min-w-0 flex-1 text-[14px]">
              <div className="flex items-center gap-2">
                <p className="min-w-0 flex-1 truncate text-[12px] text-[#888]">{item.upload ? item.file : `${item.folder}/${item.file}`}</p>
                <select value={item.folder} onChange={(e) => onChange(item.ref, item.alt, e.target.value)} className="rounded border border-[#CCC] px-2 py-1 text-[13px]">
                  {folders.map((f) => (
                    <option key={f}>{f}</option>
                  ))}
                </select>
              </div>
              <textarea
                value={item.alt}
                onChange={(e) => onChange(item.ref, e.target.value, item.folder)}
                rows={3}
                placeholder="Alt text"
                className={`mt-2 w-full rounded border px-2 py-1.5 leading-snug ${item.alt.trim() ? "border-[#CCC]" : "border-[#B3261E]"}`}
              />
            </div>
          </div>
        ))}
      </div>
      <div className="mt-6 flex items-center justify-end gap-3 text-[14px]">
        {missing > 0 && <span className="text-[12px] text-[#B3261E]">{missing} still need alt text</span>}
        <button onClick={onClose} className="rounded bg-[#424242] px-4 py-2 font-bold text-white hover:bg-[#333]">
          Done
        </button>
      </div>
    </Modal>
  );
}

function Fatal({ message }: { message: string }) {
  return (
    <div className="p-10" style={ui}>
      <h1 className="text-[20px] font-bold text-[#B3261E]">The photo editor couldn’t load</h1>
      <p className="mt-3 whitespace-pre-wrap text-[14px] text-[#444]">{message}</p>
    </div>
  );
}
