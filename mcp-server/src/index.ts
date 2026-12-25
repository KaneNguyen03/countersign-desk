export { Sandbox } from "./sandbox.ts";

export default {
  fetch() {
    return Response.json({ error: "not built yet" }, { status: 404 });
  },
} satisfies ExportedHandler<Env>;
