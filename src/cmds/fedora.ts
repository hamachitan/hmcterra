import type { Context, Probot } from "probot";
import type { Command } from "../command.ts";
import { mdFullPkgNameRegex } from "../consts.ts";
import { fedoraPackageReport, findFedoraPackages } from "../utils/fedora.ts";

const MAX_MATCHES = 20;

export default class FedoraCommand
  implements Command<Record<PropertyKey, never>> {
  flags = {};
  description =
    "Show Fedora Bodhi updates, successful Koji builds, and dist-git commits.";
  usage = "fedora [package-name|regex]";

  async exec(
    ctx: Context<"issue_comment.created">,
    app: Probot,
    args: string[],
  ): Promise<string> {
    if (args.length > 1) return `🛑 Usage: \`${this.usage}\``;
    const pattern = args[0] ??
      (!ctx.payload.issue.pull_request
        ? mdFullPkgNameRegex.exec(ctx.payload.issue.body ?? "")?.[2]
        : undefined);
    if (!pattern) {
      return "🛑 Specify a Fedora package name or regular expression.";
    }
    if (pattern.length > 200) {
      return "🛑 Package expression is too long (maximum 200 characters).";
    }
    try {
      new RegExp(pattern);
    } catch {
      return "🛑 Invalid package regular expression.";
    }
    try {
      const { exact, matches } = await findFedoraPackages(pattern);
      if (exact) {
        return await fedoraPackageReport(
          exact,
          (error) => app.log.error(error),
        );
      }
      if (!matches.length) return "No matching Fedora packages found.";
      const listed = matches.slice(0, MAX_MATCHES).map(({ name }) =>
        `- [${name}](https://src.fedoraproject.org/rpms/${
          encodeURIComponent(name)
        })`
      ).join("\n");
      const note = matches.length > MAX_MATCHES
        ? `\n\nShowing the first ${MAX_MATCHES} matches; narrow your expression.`
        : "";
      const body =
        `${listed}${note}\n\nUse \`fedora <exact-name>\` for package details.`;
      return matches.length > 10
        ? `<details>\n<summary>Fedora package matches (${
          matches.length > MAX_MATCHES ? `${MAX_MATCHES}+` : matches.length
        })</summary>\n\n${body}\n\n</details>`
        : body;
    } catch (error) {
      app.log.error(`fedora lookup failed: ${error}`);
      return "🛑 Fedora lookup failed. The upstream service may be unavailable or the expression unsupported.";
    }
  }
}
