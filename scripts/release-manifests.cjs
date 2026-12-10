// Writes latest-<edition>.json (and latest.json for the generic build) next to the installers.
const fs = require("fs");
const [dir, tag, base] = process.argv.slice(2);
const version = tag.replace(/^v/, "");
for (const f of fs.readdirSync(dir).filter((f) => f.endsWith(".exe"))) {
  const m = f.match(/^POS-(?:(.+)-)?setup\.exe$/);
  if (!m) continue;
  const manifest = {
    version,
    notes: `POS ${version}`,
    pub_date: new Date().toISOString(),
    platforms: { "windows-x86_64": { signature: fs.readFileSync(`${dir}/${f}.sig`, "utf8").trim(), url: `${base}/${f}` } },
  };
  fs.writeFileSync(`${dir}/${m[1] ? `latest-${m[1]}` : "latest"}.json`, JSON.stringify(manifest, null, 2));
}
