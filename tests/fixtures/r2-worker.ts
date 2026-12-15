import { objectStorage } from "../../packages/object-storage/src/index";
export default {
  async fetch(request: Request, env: { OBJECTS: R2Bucket }): Promise<Response> {
    const store = objectStorage(env.OBJECTS);
    if (new URL(request.url).pathname === "/failure") {
      try {
        await store.put("x".repeat(1025), "value", "text/plain");
        return new Response("unexpected success", { status: 200 });
      } catch {
        return new Response("storage failure", { status: 503 });
      }
    }
    await store.put("synthetic", "hello", "text/plain");
    const head = await store.head("synthetic");
    const body = await store.get("synthetic");
    const result = {
      type: head?.httpMetadata?.contentType,
      size: head?.size,
      body: await body?.text(),
    };
    await store.delete("synthetic");
    return Response.json({
      ...result,
      missing: (await store.get("synthetic")) === null,
    });
  },
};
