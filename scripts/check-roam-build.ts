import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BACKGROUND_CONTEXT } from "@earendil-works/pi-roam/v1";
import { pluginFacet } from "@earendil-works/pi-roam/v1/testing";

// Builds the Roam plugin from the packed package, installed offline as roam/README.md's folder
// install does. `pi-roam plugin check` never builds, and a checkout has every dev dependency, so
// both pass when the published package can't build.

const root = mkdtempSync(join(tmpdir(), "pi-sessions-roam-"));
try {
  const [tarball] = JSON.parse(
    execFileSync("npm", ["pack", "--json", "--pack-destination", root], { encoding: "utf8" }),
  );
  execFileSync("npm", ["install", "--prefix", root, "--offline", join(root, tarball.filename)]);
  const plugins = join(root, "node_modules");
  for (const facet of ["server", "worker"] as const) {
    await pluginFacet(join(plugins, "pi-sessions/roam"), facet, BACKGROUND_CONTEXT, {
      root: plugins,
    });
  }
} finally {
  rmSync(root, { recursive: true, force: true });
}
