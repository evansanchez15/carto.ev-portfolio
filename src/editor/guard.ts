// Every editor API route starts with this. The routes only exist under `npm run dev` (see
// next.config.ts), and even then they answer only the editor page itself, on this machine.
const LOCAL = new Set(["localhost", "127.0.0.1", "[::1]"]);

export function refuse(request: Request, { write = false } = {}): Response | null {
  if (process.env.NODE_ENV !== "development") return new Response("Not found", { status: 404 });
  const url = new URL(request.url);
  const host = (request.headers.get("host") ?? url.host).replace(/:\d+$/, "");
  if (!LOCAL.has(host)) return new Response("The photo editor only runs on localhost", { status: 403 });
  if (write) {
    // A custom header can't be sent cross-site without a CORS preflight, which these routes never
    // allow, so another website open in the browser can't post here.
    const origin = request.headers.get("origin");
    if (request.headers.get("x-photo-editor") !== "1" || (origin && new URL(origin).hostname.replace(/^\[|\]$/g, "") !== host.replace(/^\[|\]$/g, ""))) {
      return new Response("Forbidden", { status: 403 });
    }
  }
  return null;
}

export function failure(e: unknown) {
  const message = e instanceof Error ? e.message : String(e);
  return Response.json({ error: message }, { status: 400 });
}
