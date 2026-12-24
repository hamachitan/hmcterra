import { afterEach, expect, test, vi } from "vitest";
import { commands } from "../src/command.ts";
import app from "../src/index.ts";
import { Probot, Server } from "probot";
import { createServer } from "node:http";
import fs from "node:fs";
import {
  getManual,
  registerDashboard,
  renderDashboard,
} from "../src/dashboard.ts";

afterEach(() => vi.unstubAllEnvs());

test("manual is generated from the command registry and groups aliases", () => {
  vi.stubEnv("NODE_ENV", "production");
  const manual = getManual("1.2.3");
  expect(manual.version).toBe("1.2.3");
  expect(manual.repositories).toEqual(["terrapkg/packages"]);
  expect(manual.commands.map(({ name }) => name)).toContain("fedora");
  expect(manual.commands.find(({ name }) => name === "help")!.aliases).toEqual([
    "man",
  ]);
  expect(manual.commands).toHaveLength(Object.keys(commands).length - 1);
  expect(manual.lints).toContain("arches");
  expect(manual.lints).not.toContain("releaseBump");
});

test("page escapes metadata and does not expose environment secrets", () => {
  vi.stubEnv("PRIVATE_KEY", "secret-private-key");
  vi.stubEnv("NODE_ENV", "development");
  const page = renderDashboard('<script>alert("x")</script>');
  expect(page).toContain("&lt;script&gt;");
  expect(page).not.toContain("<script>");
  expect(page).not.toContain("secret-private-key");
  expect(page).toContain("hamachitan&#x2F;terra-test");
  expect(page).toContain("fedora [package-name|regex]");
  expect(page).toContain("changelog [--print|-p] &lt;message&gt;");
  expect(page).toContain("read-only");
  expect(page).toContain("Aliases: <code>man</code>");
  expect(page).toContain("Flag: <code>--print</code> / <code>-p</code>");
  expect(page).not.toContain("{{");
});

test("serves HTML and JSON routes with security headers and preserves health", () => {
  const routes = new Map<string, Function>();
  const router = { get: vi.fn((path, handler) => routes.set(path, handler)) };
  const getRouter = vi.fn(() => router);
  registerDashboard(getRouter as any, "1.2.3");
  expect([...routes.keys()]).toEqual([
    "/health",
    "/api/manual",
    "/",
    "/manual",
  ]);
  const res: any = {
    setHeader: vi.fn(),
    json: vi.fn(),
    send: vi.fn(),
    type: vi.fn().mockReturnThis(),
  };
  routes.get("/health")!({}, res);
  expect(res.json).toHaveBeenLastCalledWith({ version: "1.2.3" });
  routes.get("/api/manual")!({}, res);
  expect(res.json.mock.calls.at(-1)[0].commands).toEqual(
    getManual("1.2.3").commands,
  );
  for (const path of ["/", "/manual"]) {
    routes.get(path)!({}, res);
    expect(res.type).toHaveBeenLastCalledWith("html");
    expect(res.send.mock.calls.at(-1)[0]).toContain("<!doctype html>");
    expect(res.setHeader).toHaveBeenCalledWith(
      "X-Content-Type-Options",
      "nosniff",
    );
    expect(res.setHeader).toHaveBeenCalledWith(
      "Content-Security-Policy",
      expect.stringContaining("default-src 'none'"),
    );
  }
});

test("dashboard routes work on the real Probot HTTP server", async () => {
  const server = new Server({
    Probot: Probot.defaults({
      appId: 123,
      privateKey: fs.readFileSync("test/fixtures/mock-cert.pem", "utf8"),
      secret: "dashboard-test",
      logLevel: "fatal",
    }),
  });
  await server.load(app);
  const http = createServer(server.expressApp);
  await new Promise<void>((resolve) => http.listen(0, "127.0.0.1", resolve));
  const address = http.address() as { port: number };
  const base = `http://127.0.0.1:${address.port}`;
  try {
    for (const path of ["/", "/manual"]) {
      const response = await fetch(`${base}${path}`);
      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toContain("text/html");
      expect(response.headers.get("content-security-policy")).toContain(
        "default-src 'none'",
      );
      expect(await response.text()).toContain("Dashboard &amp; manual");
    }
    const metadata = await (await fetch(`${base}/api/manual`)).json();
    expect(
      metadata.commands.some((command: { name: string }) =>
        command.name === "fedora"
      ),
    ).toBe(true);
    const health = await (await fetch(`${base}/health`)).json();
    expect(health).toEqual({ version: metadata.version });
  } finally {
    await new Promise<void>((resolve, reject) =>
      http.close((error) => error ? reject(error) : resolve())
    );
  }
});
