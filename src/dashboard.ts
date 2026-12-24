import type { ApplicationFunctionOptions } from "probot";
import { commands } from "./command.ts";
import { describeCommands } from "./commandInfo.ts";
import { getServedRepositories } from "./config.ts";
import { lints } from "./linting.ts";
import { readFileSync } from "node:fs";
import Mustache from "mustache";

const template = readFileSync(
  new URL("./templates/dashboard.mustache", import.meta.url),
  "utf8",
);
Mustache.parse(template);

export function getManual(version: string) {
  return {
    name: "Hamachitan",
    version,
    repositories: getServedRepositories(),
    commands: describeCommands(commands),
    lints: lints.map(({ name }) => name),
  };
}

export function renderDashboard(version: string): string {
  const manual = getManual(version);
  return Mustache.render(template, {
    ...manual,
    commands: manual.commands.map((command) => ({
      ...command,
      hasAliases: command.aliases.length > 0,
      aliases: command.aliases.map((name, index) => ({
        name,
        last: index === command.aliases.length - 1,
      })),
      flags: Object.entries(command.flags).map(([name, aliases]) => ({
        name,
        aliases,
      })),
    })),
    lints: manual.lints.map((name, index) => ({
      name,
      last: index === manual.lints.length - 1,
    })),
  });
}

export function registerDashboard(
  getRouter: NonNullable<ApplicationFunctionOptions["getRouter"]>,
  version: string,
): void {
  const router = getRouter("/");
  router.get("/health", (_, res) => {
    res.json({ version });
  });
  router.get("/api/manual", (_, res) => {
    res.setHeader("Cache-Control", "no-cache");
    res.json(getManual(version));
  });
  const page = renderDashboard(version);
  for (const path of ["/", "/manual"]) {
    router.get(path, (_, res) => {
      res.setHeader(
        "Content-Security-Policy",
        "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",
      );
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.setHeader("Cache-Control", "no-cache");
      res.type("html").send(page);
    });
  }
}
