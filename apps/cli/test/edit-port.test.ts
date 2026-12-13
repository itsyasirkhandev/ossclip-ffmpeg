import { describe, expect, it } from "vite-plus/test";
import { EditHealthSchema } from "../src/edit-health";
import { openEditServer, resolvePortConflict, type EditPortDeps } from "../src/edit-port";

const health = (o: { workdir: string | null; pid?: number }) =>
  EditHealthSchema.parse({ app: "ossclip", workdir: o.workdir, pid: o.pid ?? 4242 });

describe("resolvePortConflict", () => {
  it("attaches when our own editor is already serving this project", () => {
    const d = resolvePortConflict({
      health: health({ workdir: "/tmp/proj" }),
      port: 5174,
      workdir: "/tmp/proj",
      interactive: true,
      pinned: false,
    });
    expect(d.kind).toBe("attach");
    expect(d).toMatchObject({ url: "http://127.0.0.1:5174" });
    expect(d.message).toBe("▸ already open at http://127.0.0.1:5174");
  });

  it("refuses instead of moving when the user PINNED the port and a stranger holds it", () => {
    const d = resolvePortConflict({
      health: null,
      port: 8080,
      workdir: "/tmp/proj",
      interactive: true,
      pinned: true,
    });
    expect(d.kind).toBe("refuse");
    expect(d.message).toContain("8080");
    expect(d.message).toContain("--port");
  });
});

/** A start seam over a set of "taken" ports, plus the deps that never fire in
 * the case under test spelled as throws — a test that silently prompted or
 * killed would otherwise pass. */
function fakeDeps(
  taken: Set<number>,
  over: Partial<EditPortDeps> = {},
): EditPortDeps & { logs: string[] } {
  const logs: string[] = [];
  return {
    logs,
    start: async (port: number) => {
      if (taken.has(port)) throw Object.assign(new Error("in use"), { code: "EADDRINUSE" });
      return { url: `http://127.0.0.1:${port}`, close: () => {} };
    },
    health: async () => null,
    interactive: false,
    ask: () => {
      throw new Error("must not prompt");
    },
    kill: () => {
      throw new Error("must not kill");
    },
    log: (l) => logs.push(l),
    wait: async () => {},
    ...over,
  };
}

describe("openEditServer", () => {
  it("bumps past a run of taken ports", async () => {
    const deps = fakeDeps(new Set([5174, 5175, 5176]));
    const r = await openEditServer("/tmp/proj", { port: 5174, pinned: false }, deps);
    expect(r).toMatchObject({ kind: "started", server: { url: "http://127.0.0.1:5177" } });
    expect(deps.logs[0]).toContain("another program");
  });

  it("stops the other project's server and takes the port back", async () => {
    const taken = new Set([5174]);
    const killed: number[] = [];
    const deps = fakeDeps(taken, {
      health: async () => health({ workdir: "/tmp/other", pid: 555 }),
      interactive: true,
      ask: async () => "stop",
      kill: (pid) => {
        killed.push(pid);
        taken.delete(5174);
      },
    });
    const r = await openEditServer("/tmp/proj", { port: 5174, pinned: false }, deps);
    expect(killed).toEqual([555]);
    expect(r).toMatchObject({ kind: "started", server: { url: "http://127.0.0.1:5174" } });
  });
});
