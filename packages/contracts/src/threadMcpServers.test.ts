import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import { ThreadMcpServers } from "./orchestratorMcp.ts";

describe("ThreadMcpServers", () => {
  const isThreadMcpServers = Schema.is(ThreadMcpServers);
  const http = { type: "http", url: "http://127.0.0.1:7341/mcp" };

  it("takes named HTTP servers with string headers", () => {
    expect(
      isThreadMcpServers({ gem: { ...http, headers: { Authorization: "Bearer x" } }, docs: http }),
    ).toBe(true);
  });

  it.each([
    ["no servers", {}],
    ["T3 Code's own name", { "t3-code": http }],
    ["a name Claude rewrites in tool names", { "gem server": http }],
    ["a stdio server", { gem: { type: "stdio", command: "gem" } }],
    ["a URL that is not HTTP", { gem: { ...http, url: "file:///mcp" } }],
    ["a header that is not a string", { gem: { ...http, headers: { Authorization: 1 } } }],
  ])("rejects %s", (_reason, servers) => {
    expect(isThreadMcpServers(servers)).toBe(false);
  });
});
