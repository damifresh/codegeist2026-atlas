// Local stub for @forge/apis - lets the harness compile & test
// before `forge login` + `forge init` regenerate real Forge code.
//
// When Forge CLI is present (real deployment), `forge init --remote`
// rewrites src/index.ts with real @forge/api.* imports. The harness
// in src/lib/ imports this stub so vitest can run without Forge.
//
// All @forge/* surface used by the harness is summarized here.

export type ForgeIssue = {
  key: string;
  summary: string;
  description?: string;
  status?: string;
  priority?: string;
  labels?: string[];
  assignee?: string;
};

export type ForgeApiRequest = {
  method: string;
  path: string;
  body?: unknown;
};

/** @forge/apis-style request dispatcher. */
export const apis = {
  request: (req: ForgeApiRequest, app?: string): Promise<unknown> => {
    // In test: returns a stub issue so the agent loop can run.
    // In prod: replaced by @forge/api
    const fake = {
      key: "PROJ-1",
      fields: {
        summary: "Stub issue",
        description: "Created by the local @forge/apis stub",
        status: { name: "To Do" },
        priority: { name: "Major" },
        labels: ["stub"],
        assignee: "stub@acme",
      },
    };
    Promise.resolve(fake);
    return Promise.resolve(fake);
  },
};

export const db = {
  putKeyValue: (k: string, v: unknown) => Promise.resolve({ [k]: v }),
  getValue: (k: string) => Promise.resolve(null),
};

export const logging = {
  info: (msg: string, meta?: unknown) => console.log(msg, meta ?? ""),
  warn: (msg: string, meta?: unknown) => console.warn(msg, meta ?? ""),
  error: (msg: string, meta?: unknown) => console.error(msg, meta ?? ""),
};