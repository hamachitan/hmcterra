import process from "node:process";

// Only enable repositories that are currently deployed. Future integrations
// can be added here without changing the dashboard or event handlers.
export function getServedRepositories(): string[] {
  return process.env.NODE_ENV === "production"
    ? ["terrapkg/packages"]
    : ["hamachitan/terra-test"];
}
