import { readFile, writeFile, readdir, unlink } from "node:fs/promises";
import { join, dirname, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { prepareVersion } from "./prepare-version.mjs";
import { cloudPublicDefines } from "./cloud-public-env.mjs";
import {
  BROWSER_ENTRYPOINTS,
  INSTALL_ENTRYPOINTS,
  SERVER_ENTRYPOINT,
  bunBrowserBuildOptions,
  copyBrowserLicenses
} from "./browser-build-config.mjs";

const APP_MANIFEST_NAME = "MTP Terminal";
const IGNORED_PUBLIC_DIRS = new Set(["vendor", "assets", "generated"]);
const LEGACY_PUBLIC_FILES = [
  "app.js",
  "app-version.js",
  "backup-format.js",
  "drawing-model.js",
  "drawing-settings.js",
  "drawing-ui.js",
  "history-codec.js",
  "market-model.js",
  "mtp.js",
  "pwa.js",
  "storage.js",
  "tbank-client.js"
];

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const publicDir = join(root, "public");
const distDir = join(root, "dist");

async function walk(dir) {
  const files = [];
  for (const item of await readdir(dir, { withFileTypes: true })) {
    const file = join(dir, item.name);
    if (item.isDirectory()) {
      if (!IGNORED_PUBLIC_DIRS.has(item.name)) files.push(...(await walk(file)));
    } else {
      files.push(file);
    }
  }
  return files;
}

function ownPublic(path) {
  const file = resolve(root, path);
  if (!file.startsWith(publicDir + sep)) throw new Error("Build output outside public");
  return file;
}

function assertBuildSuccess(label, result) {
  if (result.success) return;
  const details = result.logs.map((log) => log.message || String(log)).join("\n");
  throw new Error(`${label} build failed:\n${details}`);
}

let previous = [];
try {
  previous = JSON.parse(await readFile(join(root, ".build-manifest.json"), "utf8"));
} catch {
  /* First build has no manifest yet. */
}

for (const file of previous) {
  try {
    await unlink(ownPublic(file));
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
}

for (const file of LEGACY_PUBLIC_FILES) {
  try {
    await unlink(join(publicDir, file));
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
}

const { version, buildId } = await prepareVersion(root);
const browserOptions = bunBrowserBuildOptions(root, publicDir);

const installBuild = await Bun.build({
  ...browserOptions,
  entrypoints: INSTALL_ENTRYPOINTS.map((entry) => join(root, entry)),
  format: "iife",
  naming: { entry: "[name].[ext]" }
});
assertBuildSuccess("PWA install", installBuild);

const appBuild = await Bun.build({
  ...browserOptions,
  entrypoints: BROWSER_ENTRYPOINTS.map((entry) => join(root, entry)),
  splitting: true,
  format: "esm",
  naming: {
    entry: "[name].[ext]",
    chunk: "assets/[name]-[hash].[ext]",
    asset: "assets/[name]-[hash].[ext]"
  },
  define: {
    ...cloudPublicDefines(root),
    "process.env.NODE_ENV": '"production"',
    __MTP_RASTER_DEV__: "true"
  }
});
assertBuildSuccess("Browser app", appBuild);

const serverBuild = await Bun.build({
  entrypoints: [join(root, SERVER_ENTRYPOINT)],
  outdir: distDir,
  target: "bun",
  format: "esm",
  minify: true,
  naming: { entry: "server.[ext]" }
});
assertBuildSuccess("Server", serverBuild);

const outputs = [...installBuild.outputs, ...appBuild.outputs].map((artifact) =>
  relative(root, artifact.path).replaceAll("\\", "/")
);
await writeFile(join(root, ".build-manifest.json"), JSON.stringify(outputs));
await copyBrowserLicenses(root, publicDir);

const staticFiles = (await walk(publicDir)).filter(
  (file) => !["version.json", "service-worker.js"].includes(relative(publicDir, file))
);
const assets = [
  ...new Set([
    ...staticFiles.map((file) => relative(publicDir, file).replaceAll("\\", "/")),
    ...outputs.map((file) => relative(publicDir, ownPublic(file)).replaceAll("\\", "/"))
  ])
].sort();

const template = await readFile(join(root, "scripts/service-worker.template.js"), "utf8");
await writeFile(
  join(publicDir, "service-worker.js"),
  template.replace("__BUILD__", JSON.stringify(buildId)).replace("__ASSETS__", JSON.stringify(assets))
);
await writeFile(
  join(publicDir, "version.json"),
  JSON.stringify({ version, buildId, name: APP_MANIFEST_NAME }, null, 2) + "\n"
);
await writeFile(
  join(root, ".release-assets.json"),
  JSON.stringify([...assets, "service-worker.js", "version.json"], null, 2)
);

console.log(`${APP_MANIFEST_NAME} ${version} · build ${buildId} · ${assets.length} assets (Bun)`);
