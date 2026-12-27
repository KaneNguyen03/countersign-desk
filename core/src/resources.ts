export const sandboxPath = "/sandbox/mcp";

export const sandboxResourceOf = (resource: string) =>
  `${/^[A-Za-z][A-Za-z0-9+.-]*:\/\/[^/?#]+/.exec(resource)?.[0] ?? ""}${sandboxPath}`;
