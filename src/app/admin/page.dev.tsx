// The local photo editor for /photography. Exists only under `npm run dev` (see next.config.ts).
import type { Metadata } from "next";
import PhotoEditor from "@/editor/PhotoEditor";

export const metadata: Metadata = { title: "Photo editor", robots: { index: false, follow: false } };

export default function AdminPage() {
  return <PhotoEditor />;
}
