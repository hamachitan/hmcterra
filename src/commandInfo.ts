export interface CommandInfo {
  flags: { [flag: string]: string[] };
  description?: string;
  usage?: string;
}

export function describeCommands(commands: Record<string, CommandInfo>) {
  const groups = new Map<CommandInfo, string[]>();
  for (const [name, command] of Object.entries(commands)) {
    const names = groups.get(command) ?? [];
    names.push(name);
    groups.set(command, names);
  }
  return [...groups].map(([command, names]) => ({
    name: names[0],
    aliases: names.slice(1),
    usage: command.usage ?? names[0],
    description: command.description ?? "",
    flags: command.flags,
  }));
}
