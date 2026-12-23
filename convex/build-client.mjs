import { build } from "esbuild";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
if (
  require("../package/package.json").version !==
  require("./package.json").dependencies["autumn-js"]
) {
  throw new Error(
    "The workspace SDK and Convex declaration dependency must match"
  );
}

// Bundle the public client class without evaluating the SDK's schema exports.
const { metafile } = await build({
  entryPoints: ["../package/src/sdk/client.ts"],
  outfile: "dist/client/sdk.js",
  bundle: true,
  format: "esm",
  platform: "browser",
  target: "es2021",
  sourcemap: true,
  external: ["query-string"],
  metafile: true,
});
if (Object.keys(metafile.inputs).some((path) => path.includes("/zod/"))) {
  throw new Error("Convex client unexpectedly includes Zod");
}
