// Builds the /photography grid and filters from the place folders (places.generated.ts), the words
// in photography.ts and the order in photo-order.json. Runs on the server (at build time); the page
// passes the result to the client.
import type { StaticImageData } from "next/image";
import { photoImages } from "./photo-images";
import { filterGroups, folderPhotoAlt, getPhoto } from "./photography";
import { folders, type FolderName, type PlaceFolder } from "./places.generated";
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
 * end, in folder order; a listed id that no longer exists is skipped.
 */
export type PhotoOrder = { all: string[]; tabs: Partial<Record<string, string[]>> };
const order: PhotoOrder = photoOrder;

function toBrowserPhoto(folder: PlaceFolder, photo: PlaceFolder["photos"][number]): BrowserPhoto {
  if ("existing" in photo) {
    return {
      id: photo.existing,
      image: photoImages[photo.existing],
      alt: getPhoto(photo.existing).alt,
      filter: folder.slug,
    };
  }
  const alt = folderPhotoAlt[photo.key];
  if (!alt?.trim()) throw new Error(`${photo.key} has no alt text in src/content/photo-alt.json`);
  return { id: photo.key, image: photo.image, alt, filter: folder.slug };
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
} {
  const byName = new Map(folders.map((f) => [f.name, f]));
  const listed = new Set(filterGroups.flat());
  const unlisted = folders.map((f) => f.name).filter((name) => !listed.has(name));
  const groups: FolderName[][] = filterGroups.map((group, i) => (i === 0 ? [...group, ...unlisted] : group));

  // Alt text for a photo that's gone would otherwise sit there unnoticed.
  const keys = new Set(folders.flatMap((f) => f.photos.map((p) => p.key)));
  const stale = Object.keys(folderPhotoAlt).filter((key) => !keys.has(key));
  if (stale.length) throw new Error(`photo-alt.json has alt text for photos that aren't in a folder: ${stale.join(", ")}`);

  // Every folder photo, folders in filter order, each in folder order.
  const inFilterOrder = groups.flat().flatMap((name) => {
    const folder = byName.get(name);
    return folder ? folder.photos.map((photo) => toBrowserPhoto(folder, photo)) : [];
  });

  const tabOrders: Record<string, string[]> = {};
  for (const folder of folders) {
    const own = inFilterOrder.filter((p) => p.filter === folder.slug);
    tabOrders[folder.slug] = arrange(own, order.tabs[folder.name]).map((p) => p.id);
  }

  // A filter with no photos (an empty folder) is hidden.
  const filters = groups
    .map((group) =>
      group
        .map((name) => byName.get(name))
        .filter((f): f is PlaceFolder => !!f && f.photos.length > 0)
        .map((f) => ({ name: f.name, slug: f.slug, count: f.photos.length })),
    )
    .filter((group) => group.length > 0);

  return { photos: arrange(inFilterOrder, order.all), filterGroups: filters, tabOrders };
}
