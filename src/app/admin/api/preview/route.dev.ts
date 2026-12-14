// Photo editor previews (dev only): a 1200px JPEG of a site image, cached on disk.
import { failure, refuse } from "@/editor/guard";
import { preview } from "@/editor/server";

export async function GET(request: Request) {
  const no = refuse(request);
  if (no) return no;
  try {
    const rel = new URL(request.url).searchParams.get("p") ?? "";
    return new Response(new Uint8Array(await preview(rel)), {
      headers: { "content-type": "image/jpeg", "cache-control": "private, max-age=31536000, immutable" },
    });
  } catch (e) {
    return failure(e);
  }
}
