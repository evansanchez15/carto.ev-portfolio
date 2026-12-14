// Photo editor API (dev only): GET the current photos and order, POST a plan to save.
import { failure, refuse } from "@/editor/guard";
import { readState, save, type Plan } from "@/editor/server";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const no = refuse(request);
  if (no) return no;
  try {
    return Response.json(await readState());
  } catch (e) {
    return failure(e);
  }
}

export async function POST(request: Request) {
  const no = refuse(request, { write: true });
  if (no) return no;
  try {
    const form = await request.formData();
    const plan = JSON.parse(String(form.get("plan"))) as Plan;
    const uploads = await Promise.all(
      form.getAll("upload").map(async (f) => {
        const file = f as File;
        return { name: file.name, data: Buffer.from(await file.arrayBuffer()) };
      }),
    );
    return Response.json(await save(plan, uploads));
  } catch (e) {
    return failure(e);
  }
}
