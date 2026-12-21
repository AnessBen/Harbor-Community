import { builtinModules, createRequire } from "node:module";
import { build } from "vite";
import postcss from "postcss";
import oklab from "@csstools/postcss-oklab-function";
import cascadeLayers from "@csstools/postcss-cascade-layers";
import {
  compactLayerPadding,
  compileClassTokens,
  deferGameRules,
  removeNativeStyles,
  webOsSelectors,
  webOsTransforms,
} from "./webos-transforms.mjs";
import {
  cpSync,
  mkdirSync,
  copyFileSync,
  renameSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
const { version } = JSON.parse(readFileSync("package.json", "utf8"));
const output = "dist-webos/app";
// LG reserves the services directory for Luna services and omits it from web apps.
renameSync(output + "/services", output + "/provider-icons");

// Chromium 87 ignores entire @layer blocks, including all Tailwind utilities.
let selectorFallbacks = "";
let startupStyles;
for (const file of readdirSync(output + "/assets")) {
  const path = output + "/assets/" + file;
  if (file.endsWith(".js")) {
    // Theme presets write colors inline and override the compiled stylesheet.
    const js = readFileSync(path, "utf8");
    const rgb = js
      .replaceAll("./services/", "./provider-icons/")
      .replace(/oklch\([\d. %/]+\)/g, (color) => {
        const rule = postcss([oklab()]).process(".theme{color:" + color + "}", { from: undefined });
        return rule.root.first.first.value;
      });
    if (rgb !== js) writeFileSync(path, rgb);
    continue;
  }
  if (!file.endsWith(".css")) continue;
  const result = await postcss([oklab(), cascadeLayers()]).process(readFileSync(path, "utf8"), {
    from: path,
  });
  removeNativeStyles(result.root);
  compactLayerPadding(result.root);
  compileClassTokens(result.root);
  webOsTransforms(result.root);
  selectorFallbacks += webOsSelectors(result.root)
    .toString()
    .replaceAll(/(\d)dvh\b/g, "$1vh");
  // Keep the exact cascade, including interleaved media and theme rules,
  // when Games opens. Both files resolve their assets relative to assets/.
  if (startupStyles) throw new Error("Expected a single webOS stylesheet");
  startupStyles = file;
  writeFileSync(
    output + "/assets/full-" + file,
    result.root.toString().replaceAll(/(\d)dvh\b/g, "$1vh"),
  );
  deferGameRules(result.root);
  writeFileSync(path, result.root.toString().replaceAll(/(\d)dvh\b/g, "$1vh"));
}

// LG loads IPKs from file://, where module script requests can fail CORS.
// Keep lazy routes by loading Rollup's System.register chunks as classic scripts.
const require = createRequire(import.meta.url);
copyFileSync(require.resolve("systemjs/dist/s.min.js"), output + "/system.js");
copyFileSync("node_modules/systemjs/LICENSE", output + "/systemjs-license.txt");
const html = readFileSync(output + "/index.html", "utf8");
const entry = html.match(/<script type="module"[^>]*src="(\.\/assets\/[^"]+\.js)"[^>]*><\/script>/);
if (!entry) throw new Error("Missing webOS entry script");
if (!startupStyles || !html.includes(`href="./assets/${startupStyles}"`))
  throw new Error("Missing webOS stylesheet");
writeFileSync(
  output + "/index.html",
  html
    .replace(
      `href="./assets/${startupStyles}"`,
      `href="./assets/${startupStyles}" data-webos-games="./assets/full-${startupStyles}"`,
    )
    .replace("</head>", '<link id="inert-style" rel="stylesheet" href="./compat.css"></head>')
    .replace(
      entry[0],
      `<script src="./system.js"></script>
<script>
  const createScript = System.createScript;
  System.createScript = function(url) {
    const script = createScript.call(this, url);
    if (url.startsWith("file:")) script.removeAttribute("crossorigin");
    return script;
  };
  window.addEventListener("DOMContentLoaded", () => System.import("${entry[1]}"));
</script>`,
    )
    .replaceAll('rel="stylesheet" crossorigin href="./', 'rel="stylesheet" href="./'),
);
for (const asset of [
  "icon.png",
  "largeIcon.png",
  "harbor-intro.webp",
  "harbor-ship.webp",
  "harbor-wordmark.webp",
]) {
  copyFileSync("webos/" + asset, output + "/" + asset);
}
writeFileSync(
  output + "/compat.css",
  selectorFallbacks + "\n" + readFileSync("webos/compat.css", "utf8"),
);
writeFileSync(
  output + "/appinfo.json",
  JSON.stringify(
    {
      id: "app.harbor.tv",
      title: "Harbor",
      vendor: "Harbor Community",
      version,
      type: "web",
      main: "index.html",
      icon: "icon.png",
      largeIcon: "largeIcon.png",
      iconColor: "#111214",
      resolution: "1920x1080",
      disableBackHistoryAPI: true,
      requiredACG: [],
    },
    null,
    2,
  ),
);

// Bundle the pure JS WebSocket implementation. webos-service is provided by LG.
const service = "dist-webos/setup";
mkdirSync(service, { recursive: true });
for (const name of ["package.json", "services.json"]) {
  copyFileSync("webos/setup/" + name, service + "/" + name);
}
copyFileSync("webos/setup/service.cjs", service + "/service.js");
await build({
  configFile: false,
  publicDir: false,
  build: {
    outDir: service,
    emptyOutDir: false,
    target: "node12",
    lib: { entry: "webos/setup/discovery.mjs", formats: ["cjs"], fileName: () => "discovery.cjs" },
    rollupOptions: { external: builtinModules },
  },
});
const ws = require.resolve("ws/package.json").replace(/package\.json$/, "");
cpSync(ws, service + "/node_modules/ws", { recursive: true });
