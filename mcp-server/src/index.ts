import { mcpHandler, siteHostnames } from "./mcp.ts";

export { Sandbox } from "./sandbox.ts";

export default {
  fetch(request, env, ctx) {
    return mcpHandler(siteHostnames(env.SITE_HOSTNAMES))(request, env, ctx);
  },
} satisfies ExportedHandler<Env>;
