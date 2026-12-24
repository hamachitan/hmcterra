import { afterEach, expect, test, vi } from "vitest";
import FedoraCommand from "../src/cmds/fedora.ts";
import { Invocation } from "../src/command.ts";
import { encodeRpcValue } from "../src/utils/xmlrpc.ts";

const pkg = { id: 1088, name: "bash" };
const app = () => ({ log: { error: vi.fn() } }) as any;
const context = (body = "", pullRequest = false) =>
  ({
    payload: { issue: { body, ...(pullRequest ? { pull_request: {} } : {}) } },
  }) as any;
const issueBody = "### Full Raw Package Name\n\nbash-5.3-1.fc45.x86_64\n";
const command = new FedoraCommand();

function mockServices({
  exact = pkg as typeof pkg | null,
  matches = [] as typeof pkg[],
  failKoji = false,
  failBodhi = false,
  failBranches = false,
  empty = false,
} = {}) {
  const rpcCalls: { method: string; body: string }[] = [];
  const fetch = vi.fn(async (input: string, options?: RequestInit) => {
    const url = new URL(input);
    if (url.hostname === "koji.fedoraproject.org") {
      const body = String(options?.body);
      const method = /<methodName>(.+?)<\/methodName>/.exec(body)![1];
      rpcCalls.push({ method, body });
      if (failKoji && method !== "getPackage") {
        return new Response("down", { status: 503 });
      }
      const value = method === "getPackage"
        ? exact
        : method === "search"
        ? matches
        : empty
        ? []
        : [{
          build_id: 42,
          nvr: "bash-5.3-2.fc45",
          completion_time: "2026-12-01 12:00:00+00:00",
        }];
      return new Response(
        `<methodResponse><params><param>${
          encodeRpcValue(value)
        }</param></params></methodResponse>`,
      );
    }
    if (url.pathname === "/releases/") {
      return Response.json({
        releases: [
          { name: "F45", branch: "f45", version: "45" },
          { name: "F45F", branch: "f45", version: "45" },
          { name: "EPEL-9", branch: "epel9", version: "9" },
        ],
      });
    }
    if (url.pathname === "/updates/") {
      if (failBodhi) return new Response("down", { status: 503 });
      const page = url.searchParams.get("page");
      return Response.json({
        pages: empty ? 1 : 2,
        updates: empty ? [] : [{
          url: `https://bodhi.fedoraproject.org/updates/${
            page === "2" ? "newest-stable" : "recently-submitted"
          }`,
          date_stable: page === "2"
            ? "2026-12-20 12:00:00"
            : "2026-12-01 12:00:00",
          builds: [{ nvr: "bash-5.3-1.fc45" }],
        }],
      });
    }
    if (url.pathname.endsWith("/git/branches")) {
      if (failBranches) return new Response("down", { status: 503 });
      return Response.json({
        branches: empty
          ? {}
          : { f45: "abcdef0123456789", rawhide: "fedcba0123456789" },
      });
    }
    throw new Error(`Unexpected request: ${input}`);
  });
  vi.stubGlobal("fetch", fetch);
  return { fetch, rpcCalls };
}

afterEach(() => vi.unstubAllGlobals());

test("exact name wins and reports current branches with all three links", async () => {
  const { rpcCalls, fetch } = mockServices();
  const result = await new Invocation("fedora bash").exec(context(), app());
  expect(rpcCalls.some(({ method }) => method === "search")).toBe(false);
  expect(result).toContain("#### f45");
  expect(result).toContain("#### rawhide");
  expect(result).not.toContain("#### epel9");
  expect(result.match(/#### f45/g)).toHaveLength(1);
  expect(result).toContain("updates/newest-stable");
  expect(result).not.toContain("updates/recently-submitted");
  expect(result).toContain("2026-12-20");
  expect(result).toContain("bash-5.3-2.fc45");
  expect(result).toContain("buildinfo?buildID=42");
  expect(result).toContain("/rpms/bash/c/abcdef0123456789?branch=f45");
  expect(result).toContain("not applicable (rolling release)");
  expect(rpcCalls.find(({ method }) => method === "listBuilds")!.body)
    .toContain("<name>state</name><value><int>1</int>");
  expect(fetch.mock.calls.some(([url]) => url.includes("with_commits=true")))
    .toBe(true);
});

test("regex returns matches, hiding large lists without doing per-package lookups", async () => {
  const matches = Array.from(
    { length: 51 },
    (_, i) => ({ id: i, name: `bash-${i}` }),
  );
  const { rpcCalls } = mockServices({ exact: null, matches });
  const result = await command.exec(context(), app(), ["^bash-"]);
  expect(result).toContain("<details>");
  expect(result).toContain("</details>");
  expect(result).toContain("first 20 matches");
  expect(result).toContain("/rpms/bash-0");
  expect(result).not.toContain("/rpms/bash-50");
  expect(rpcCalls.map(({ method }) => method)).toEqual([
    "getPackage",
    "search",
  ]);
  expect(rpcCalls[1].body).toContain("<string>regexp</string>");
  expect(rpcCalls[1].body).toContain("<name>limit</name><value><int>51</int>");
});

test("small regex matches remain expanded and no matches is clear", async () => {
  mockServices({ exact: null, matches: [pkg] });
  expect(await command.exec(context(), app(), ["^bash$"])).not.toContain(
    "<details>",
  );
  mockServices({ exact: null });
  expect(await command.exec(context(), app(), ["nonexistent"])).toContain(
    "No matching",
  );
});

test("optional argument is detected from issue body, but not PR bodies", async () => {
  mockServices();
  expect(await command.exec(context(issueBody), app(), [])).toContain(
    "### Fedora: bash",
  );
  expect(await command.exec(context(issueBody, true), app(), [])).toContain(
    "Specify",
  );
});

test("rejects missing, invalid, oversized and extra arguments without network calls", async () => {
  const { fetch } = mockServices();
  expect(await command.exec(context(), app(), [])).toContain("Specify");
  expect(await command.exec(context(), app(), ["["])).toContain("Invalid");
  expect(await command.exec(context(), app(), ["x".repeat(201)])).toContain(
    "too long",
  );
  expect(await command.exec(context(), app(), ["bash", "extra"])).toContain(
    "Usage",
  );
  expect(fetch).not.toHaveBeenCalled();
});

test("partial upstream failures retain other data, not a misleading 'none'", async () => {
  mockServices({ failBodhi: true, failKoji: true });
  const bot = app();
  const result = await command.exec(context(), bot, ["bash"]);
  expect(result).toContain("unavailable (upstream request failed)");
  expect(result).toContain("/rpms/bash/c/abcdef");
  expect(bot.log.error).toHaveBeenCalled();
  mockServices({ failBranches: true });
  const other = await command.exec(context(), bot, ["bash"]);
  expect(other).toContain("Last dist-git commit: unavailable");
  expect(other).toContain("buildinfo?buildID=42");
});

test("missing upstream records and total failure have clear responses", async () => {
  mockServices({ empty: true });
  const result = await command.exec(context(), app(), ["bash"]);
  expect(result).toContain("Bodhi stable: none");
  expect(result).toContain("Last successful Koji build: none");
  expect(result).toContain("no branch");
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("down")));
  expect(await command.exec(context(), app(), ["bash"])).toContain(
    "lookup failed",
  );
});
