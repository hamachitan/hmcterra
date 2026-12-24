// vim: ts=2 sw=2
import type { Command } from "../command.ts";
import { type CommandInfo, describeCommands } from "../commandInfo.ts";

export default class HelpCommand
  implements Command<Record<PropertyKey, never>> {
  flags = {};
  description = "List all available commands and their usages.";
  usage = "help";
  commands: Record<string, CommandInfo> = {};

  exec(): Promise<string> {
    const lines = describeCommands(this.commands).map((command) => {
      const { usage, aliases } = command;
      let line = `- \`${usage}\`\n  ${command.description}`;
      if (aliases.length > 0) {
        line += `\n  Aliases: ${
          aliases.map((name) => `\`${name}\``).join(", ")
        }`;
      }
      return line;
    });

    return Promise.resolve([
      "### Available commands",
      "",
      "Use `@hamachitan <command>` or `hmct <command>`.",
      "Commands are parsed line by line.",
      "",
      lines.join("\n"),
    ].join("\n"));
  }
}
