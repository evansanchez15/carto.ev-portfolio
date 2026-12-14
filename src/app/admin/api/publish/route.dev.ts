// Photo editor publishing (dev only): GET whether there's anything to publish, POST to build,
// commit and push to main.
import { failure, refuse } from "@/editor/guard";
import { publish, publishStatus } from "@/editor/server";

export const dynamic = "force-dynamic";
export const maxDuration = 600;

export async function GET(request: Request) {
  const no = refuse(request);
  if (no) return no;
  try {
    return Response.json(await publishStatus());
  } catch (e) {
    return failure(e);
  }
}

export async function POST(request: Request) {
  const no = refuse(request, { write: true });
  if (no) return no;
  try {
    return Response.json(await publish());
  } catch (e) {
    return failure(e);
  }
}
