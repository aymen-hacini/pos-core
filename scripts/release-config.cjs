// Prints the Tauri config for a release build of one edition (updater artifacts on).
const fs = require("fs");
const id = process.argv[2];
const base = id === "all" ? {} : JSON.parse(fs.readFileSync(`src-tauri/editions/${id}.json`, "utf8"));
base.bundle = { ...(base.bundle || {}), createUpdaterArtifacts: true };
process.stdout.write(JSON.stringify(base));
