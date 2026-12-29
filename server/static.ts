import { extname, resolve, sep } from "node:path";
import { CACHE_CONTROL, MIME_TYPES, SECURITY_HEADERS } from "./constants.ts";

export async function handleStaticRequest(
  request: Request,
  pathname: string,
  publicDir: string,
  basePath: string
): Promise<Response> {
  if (request.method !== "GET" && request.method !== "HEAD") {
    return new Response(null, {
      status: 405,
      headers: { ...SECURITY_HEADERS, Allow: "GET, HEAD" }
    });
  }

  let normalizedPath = pathname;
  if (basePath) {
    if (normalizedPath === basePath) {
      return new Response(null, {
        status: 308,
        headers: { ...SECURITY_HEADERS, Location: `${basePath}/` }
      });
    }
    if (!normalizedPath.startsWith(`${basePath}/`)) {
      return new Response(null, { status: 404, headers: SECURITY_HEADERS });
    }
    normalizedPath = normalizedPath.slice(basePath.length);
  }

  let relativePath: string;
  try {
    relativePath = decodeURIComponent(normalizedPath.slice(1)) || "index.html";
  } catch {
    return new Response(null, { status: 400, headers: SECURITY_HEADERS });
  }

  const absolutePath = resolve(publicDir, relativePath);
  if (absolutePath !== publicDir && !absolutePath.startsWith(publicDir + sep)) {
    return new Response(null, { status: 403, headers: SECURITY_HEADERS });
  }

  const file = Bun.file(absolutePath);
  if (!(await file.exists())) {
    return new Response(null, { status: 404, headers: SECURITY_HEADERS });
  }

  const ext = extname(relativePath).toLowerCase();
  const headers: Record<string, string> = {
    ...SECURITY_HEADERS,
    "Content-Type": MIME_TYPES[ext] || "application/octet-stream",
    "Cache-Control":
      relativePath === "version.json"
        ? CACHE_CONTROL.noStore
        : relativePath.startsWith("assets/")
          ? CACHE_CONTROL.immutableAsset
          : CACHE_CONTROL.noCache
  };

  if (relativePath === "service-worker.js") {
    headers["Service-Worker-Allowed"] = `${basePath}/`;
  }

  return new Response(request.method === "HEAD" ? null : file, { status: 200, headers });
}
