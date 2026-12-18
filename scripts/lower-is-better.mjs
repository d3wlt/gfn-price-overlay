import { readFileSync } from "node:fs";

const path = process.argv[2];
if (!path) {
  console.error("usage: node scripts/lower-is-better.mjs <path-to-ee2-stats.ndjson>");
  process.exit(1);
}

const ids = new Set();
for (const line of readFileSync(path, "utf8").split("\n")) {
  if (!line.trim()) continue;
  const stat = JSON.parse(line);
  const direction = stat.better * (stat.trade && stat.trade.inverted ? -1 : 1);
  if (direction !== -1) continue;
  for (const group of Object.values((stat.trade && stat.trade.ids) || {})) for (const id of group) ids.add(id);
}

const body = [...ids].sort().map((id) => "  " + JSON.stringify(id) + ",\n").join("");
process.stdout.write(
  "// Lower-is-better stat ids from Exiled Exchange 2 (MIT, github.com/Kvan7/Exiled-Exchange-2)\n" +
    "export const LOWER_IS_BETTER = new Set([\n" + body + "]);\n"
);
