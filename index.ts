/** Cloudflare Worker entry point for the vinext-starter template. */
import { handleImageOptimization, DEFAULT_DEVICE_SIZES, DEFAULT_IMAGE_SIZES } from "vinext/server/image-optimization";
import handler from "vinext/server/app-router-entry";

interface Env {
  ASSETS: Fetcher;
  DB: D1Database;
  BUCKET: R2Bucket;
  IMAGES: {
    input(stream: ReadableStream): {
      transform(options: Record<string, unknown>): {
        output(options: { format: string; quality: number }): Promise<{ response(): Response }>;
      };
    };
  };
}

interface ExecutionContext {
  waitUntil(promise: Promise<unknown>): void;
  passThroughOnException(): void;
}

function documentOwner(request: Request) {
  return request.headers.get("oai-authenticated-user-email") || "workspace-owner";
}

async function handleDocumentsApi(request: Request, env: Env): Promise<Response> {
  const owner = documentOwner(request);

  if (request.method === "GET") {
    const result = await env.DB.prepare(
      `SELECT id, name, size, pages, extracted_text AS text, created_at AS createdAt
       FROM documents WHERE owner = ? ORDER BY created_at DESC LIMIT 30`,
    ).bind(owner).all();
    return Response.json({ documents: result.results });
  }

  if (request.method === "POST") {
    const formData = await request.formData();
    const file = formData.get("file");
    const id = String(formData.get("id") || `${Date.now()}-${Math.random().toString(36).slice(2)}`);
    const text = String(formData.get("text") || "").slice(0, 1_500_000);
    const pages = Math.max(1, Number(formData.get("pages") || 1));
    if (!(file instanceof File) || !text.trim()) {
      return Response.json({ error: "A readable document is required." }, { status: 400 });
    }
    if (file.size > 10_000_000) {
      return Response.json({ error: "Files must be 10 MB or smaller." }, { status: 413 });
    }
    const objectKey = `${encodeURIComponent(owner)}/${id}/${file.name}`;
    await env.BUCKET.put(objectKey, file.stream(), {
      httpMetadata: { contentType: file.type || "application/octet-stream" },
    });
    await env.DB.prepare(
      `INSERT INTO documents
       (id, owner, name, mime_type, size, pages, extracted_text, object_key, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(
      id,
      owner,
      file.name,
      file.type || "application/octet-stream",
      file.size,
      pages,
      text,
      objectKey,
      Date.now(),
    ).run();
    return Response.json({ id, name: file.name }, { status: 201 });
  }

  if (request.method === "DELETE") {
    const id = new URL(request.url).searchParams.get("id");
    if (!id) return Response.json({ error: "id is required" }, { status: 400 });
    const record = await env.DB.prepare(
      "SELECT object_key AS objectKey FROM documents WHERE id = ? AND owner = ? LIMIT 1",
    ).bind(id, owner).first<{ objectKey: string }>();
    if (record?.objectKey) {
      await env.BUCKET.delete(record.objectKey);
      await env.DB.prepare("DELETE FROM documents WHERE id = ? AND owner = ?").bind(id, owner).run();
    }
    return Response.json({ ok: true });
  }

  return new Response("Method not allowed", { status: 405 });
}

// Image security config. SVG sources with .svg extension auto-skip the
// optimization endpoint on the client side (served directly, no proxy).
// To route SVGs through the optimizer (with security headers), set
// dangerouslyAllowSVG: true in next.config.js and uncomment below:
// const imageConfig: ImageConfig = { dangerouslyAllowSVG: true };

const worker = {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === "/api/documents") {
      try {
        return await handleDocumentsApi(request, env);
      } catch (error) {
        const message = error instanceof Error ? error.message : "Document storage is unavailable.";
        return Response.json({ error: message, documents: [] }, { status: 503 });
      }
    }

    if (url.pathname === "/_vinext/image") {
      const allowedWidths = [...DEFAULT_DEVICE_SIZES, ...DEFAULT_IMAGE_SIZES];
      return handleImageOptimization(request, {
        fetchAsset: (path) => env.ASSETS.fetch(new Request(new URL(path, request.url))),
        transformImage: async (body, { width, format, quality }) => {
          const result = await env.IMAGES.input(body).transform(width > 0 ? { width } : {}).output({ format, quality });
          return result.response();
        },
      }, allowedWidths);
    }

    return handler.fetch(request, env, ctx);
  },
};

export default worker;
