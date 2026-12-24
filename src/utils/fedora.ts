import { kojiCall } from "./xmlrpc.ts";

const BODHI = "https://bodhi.fedoraproject.org";
const DISTGIT = "https://src.fedoraproject.org";

interface Release {
  name: string;
  branch: string;
  version: string;
}
interface Package {
  id: number;
  name: string;
}
interface Build {
  build_id: number;
  nvr: string;
  completion_time: string;
}
interface Update {
  url: string;
  date_stable: string | null;
  builds: { nvr: string }[];
}

async function getJson<T>(url: string): Promise<T> {
  const response = await fetch(url, { signal: AbortSignal.timeout(20_000) });
  if (!response.ok) throw new Error(`HTTP ${response.status}: ${url}`);
  return await response.json() as T;
}

export async function findFedoraPackages(pattern: string): Promise<{
  exact: Package | null;
  matches: Package[];
}> {
  // Exact names always take precedence over regular-expression matches.
  const exact = await kojiCall<Package | null>("getPackage", [pattern]);
  if (exact) return { exact, matches: [] };
  const matches = await kojiCall<Package[]>("search", [
    pattern,
    "package",
    "regexp",
  ], {
    queryOpts: { limit: 51, order: "name" },
  });
  return { exact: null, matches };
}

export async function getFedoraReleases(): Promise<Release[]> {
  const data = await getJson<{ releases: Release[] }>(
    `${BODHI}/releases/?state=current`,
  );
  return [
    ...data.releases.filter((release) => /^F\d+$/.test(release.name))
      .sort((a, b) => Number(b.version) - Number(a.version)),
    { name: "Rawhide", branch: "rawhide", version: "rawhide" },
  ];
}

async function lastStableUpdate(
  name: string,
  release: Release,
): Promise<string> {
  if (release.branch === "rawhide") return "not applicable (rolling release)";
  const query = new URLSearchParams({
    packages: name,
    releases: release.name,
    status: "stable",
    rows_per_page: "100",
  });
  // Bodhi sorts by submission date, not stable-push date. Read every page
  // before choosing the last stable promotion (including older submissions).
  const data = await getJson<{ updates: Update[]; pages: number }>(
    `${BODHI}/updates/?${query}`,
  );
  if (data.pages > 20) throw new Error("Too many Bodhi update pages");
  const updates = [...data.updates];
  for (let page = 2; page <= data.pages; page++) {
    query.set("page", String(page));
    const next = await getJson<{ updates: Update[] }>(
      `${BODHI}/updates/?${query}`,
    );
    updates.push(...next.updates);
  }
  const packageBuilds = (item: Update) =>
    item.builds.filter((build) =>
      build.nvr.split("-").slice(0, -2).join("-") === name
    );
  const update =
    updates.filter((item) => item.date_stable && packageBuilds(item).length)
      .sort((a, b) =>
        (b.date_stable ?? "").localeCompare(a.date_stable ?? "")
      )[0];
  if (!update) return "none";
  const builds = packageBuilds(update);
  return `[${builds.map((build) => build.nvr).join(", ")}](${update.url}) — ${
    update.date_stable ?? "date unknown"
  } UTC`;
}

async function lastBuild(pkg: Package, release: Release): Promise<string> {
  const builds = release.branch === "rawhide"
    ? await kojiCall<Build[]>("listTagged", ["rawhide"], {
      package: pkg.name,
      latest: true,
      inherit: true,
    })
    : await kojiCall<Build[]>("listBuilds", [], {
      packageID: pkg.id,
      state: 1,
      pattern: `${pkg.name}-*.fc${release.version}`,
      queryOpts: { limit: 1, order: "-completion_time" },
    });
  const build = builds[0];
  return build
    ? `[${build.nvr}](https://koji.fedoraproject.org/koji/buildinfo?buildID=${build.build_id}) — ${build.completion_time}`
    : "none";
}

export async function fedoraPackageReport(
  pkg: Package,
  onError: (error: unknown) => void,
): Promise<string> {
  const [releases, branches] = await Promise.all([
    getFedoraReleases(),
    getJson<{ branches: Record<string, string> }>(
      `${DISTGIT}/api/0/rpms/${
        encodeURIComponent(pkg.name)
      }/git/branches?with_commits=true`,
    ).catch((error) => {
      onError(error);
      return null;
    }),
  ]);
  const safe = async (request: Promise<string>) => {
    try {
      return await request;
    } catch (error) {
      onError(error);
      return "unavailable (upstream request failed)";
    }
  };
  const sections = await Promise.all(releases.map(async (release) => {
    const [bodhi, koji] = await Promise.all([
      safe(lastStableUpdate(pkg.name, release)),
      safe(lastBuild(pkg, release)),
    ]);
    const sha = branches?.branches[release.branch];
    const commit = branches === null
      ? "unavailable (upstream request failed)"
      : sha
      ? `[${sha.slice(0, 7)}](${DISTGIT}/rpms/${
        encodeURIComponent(pkg.name)
      }/c/${sha}?branch=${release.branch})`
      : "no branch";
    return `#### ${release.branch}\n- Bodhi stable: ${bodhi}\n- Last successful Koji build: ${koji}\n- Last dist-git commit: ${commit}`;
  }));
  return `### Fedora: ${pkg.name}\n\n${sections.join("\n\n")}`;
}
