// Builds the /photography grid and filters from the place folders (places.generated.ts), the words
// in photography.ts, the filters in photo-filters.json and the order in photo-order.json. Runs on the server (at build time); the page
// passes the result to the client.
import type { StaticImageData } from "next/image";
import { fitColumns, keepColumns } from "@/app/photography/balance";
import { photoImages } from "./photo-images";
import { folderPhotoAlt, getPhoto } from "./photography";
import { folders, type PlaceFolder } from "./places.generated";
import photoFilters from "./photo-filters.json";
import photoOrder from "./photo-order.json";

export type BrowserPhoto = {
  /** photoN.jpg for the original frames, "Folder/file.jpg" for the rest. */
  id: string;
  image: StaticImageData;
  alt: string;
  /** Slug of the filter (folder) the photo belongs to. */
  filter: string;
};

export type Filter = { name: string; slug: string; count: number };

/**
 * The saved order: All, and each filter on its own (keyed by folder name), as photo ids. Written
 * by the photo editor. A photo that isn't listed (e.g. dropped into a folder by hand) goes at the
 * end, in folder order; a listed id that no longer exists is skipped. `columns` is the column of each
 * photo in the same lists, as a string of L and R (see balance.ts).
 */
export type PhotoOrder = {
  all: string[];
  tabs: Partial<Record<string, string[]>>;
  columns?: { all: string; tabs: Partial<Record<string, string>> };
};
const order: PhotoOrder = photoOrder;

/**
 * The filters, top to bottom: the places, then (after a small gap) the filters that aren't places.
 * Each is a folder in public/assets/images/portfolio/ and the name shown for it, which can differ
 * from the folder's (renaming a filter in the editor doesn't move any files). A folder that isn't
 * listed is added to the end of the places under its own name; a folder with no photos is hidden.
 */
export type FilterEntry = { folder: string; name: string };
const filterEntries: FilterEntry[][] = photoFilters.groups;

/** The filter's URL value (?place=…), from its displayed name: "New Mexico" -> "new-mexico". */
export const slugOf = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

function toBrowserPhoto(filter: string, photo: PlaceFolder["photos"][number]): BrowserPhoto {
  if ("existing" in photo) {
    return {
      id: photo.existing,
      image: photoImages[photo.existing],
      alt: getPhoto(photo.existing).alt,
      filter,
    };
  }
  const alt = folderPhotoAlt[photo.key];
  if (!alt?.trim()) throw new Error(`${photo.key} has no alt text in src/content/photo-alt.json`);
  return { id: photo.key, image: photo.image, alt, filter };
}

/** `photos` in the order of `ids`, then any that aren't listed, in their existing order. */
export function arrange<T extends { id: string }>(photos: T[], ids: readonly string[] = []): T[] {
  const byId = new Map(photos.map((p) => [p.id, p]));
  const out: T[] = [];
  const used = new Set<string>();
  for (const id of ids) {
    const photo = byId.get(id);
    if (photo && !used.has(id)) {
      out.push(photo);
      used.add(id);
    }
  }
  for (const photo of photos) if (!used.has(photo.id)) out.push(photo);
  return out;
}

export function photoBrowserData(): {
  photos: BrowserPhoto[];
  filterGroups: Filter[][];
  /** Each filter's own order (filter slug -> photo ids). */
  tabOrders: Record<string, string[]>;
  /** The column (L or R) of each photo, in All and in each filter (by slug), in the same order. */
  columns: { all: string; tabs: Record<string, string> };
} {
  const byName = new Map<string, PlaceFolder>(folders.map((f) => [f.name, f]));
  const listed = new Set(filterEntries.flat().map((e) => e.folder));
  const unlisted = folders.filter((f) => !listed.has(f.name)).map((f) => ({ folder: f.name, name: f.name }));
  const groups = filterEntries
    .map((group, i) => (i === 0 ? [...group, ...unlisted] : group))
    .map((group) => group.filter((e) => byName.has(e.folder)));
  const slugFor = new Map(groups.flat().map((e) => [e.folder, slugOf(e.name)]));
  const slugs = [...slugFor.values()];
  const clash = slugs.find((slug, i) => !slug || slugs.indexOf(slug) !== i);
  if (clash !== undefined) throw new Error(`Two filters in photo-filters.json have the same (or an empty) URL name: "${clash}"`);

  // Alt text for a photo that's gone would otherwise sit there unnoticed.
  const keys = new Set(folders.flatMap((f) => f.photos.map((p) => p.key)));
  const stale = Object.keys(folderPhotoAlt).filter((key) => !keys.has(key));
  if (stale.length) throw new Error(`photo-alt.json has alt text for photos that aren't in a folder: ${stale.join(", ")}`);

  // Every folder photo, folders in filter order, each in folder order.
  const inFilterOrder = groups.flat().flatMap(({ folder }) =>
    byName.get(folder)!.photos.map((photo) => toBrowserPhoto(slugFor.get(folder)!, photo)),
  );

  const columnsFor = (photos: BrowserPhoto[], ids: readonly string[] = [], saved = "") => {
    const there = new Set(photos.map((p) => p.id));
    return fitColumns(photos.map((p) => p.image), keepColumns(ids, saved, (id) => there.has(id)));
  };
  const tabOrders: Record<string, string[]> = {};
  const tabColumns: Record<string, string> = {};
  for (const { folder } of groups.flat()) {
    const slug = slugFor.get(folder)!;
    const own = inFilterOrder.filter((p) => p.filter === slug);
    const arranged = arrange(own, order.tabs[folder]);
    tabOrders[slug] = arranged.map((p) => p.id);
    tabColumns[slug] = columnsFor(arranged, order.tabs[folder], order.columns?.tabs[folder]);
  }

  // A filter with no photos (an empty folder) is hidden.
  const filters = groups
    .map((group) =>
      group
        .filter((e) => byName.get(e.folder)!.photos.length > 0)
        .map((e) => ({ name: e.name, slug: slugFor.get(e.folder)!, count: byName.get(e.folder)!.photos.length })),
    )
    .filter((group) => group.length > 0);

  const photos = arrange(inFilterOrder, order.all);
  const columns = { all: columnsFor(photos, order.all, order.columns?.all), tabs: tabColumns };
  return { photos, filterGroups: filters, tabOrders, columns };
}
