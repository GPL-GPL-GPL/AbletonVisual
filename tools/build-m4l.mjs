import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const sourceDir = resolve(root, "max-for-live", "src");
const outputDir = resolve(root, "max-for-live", "package", "v2-sync-sender");
const maxpatPath = resolve(sourceDir, "v2-sync-sender.maxpat");
const amxdName = "v2 Sync Sender.amxd";

rmSync(outputDir, { force: true, recursive: true });
mkdirSync(outputDir, { recursive: true });

cpSync(maxpatPath, resolve(outputDir, "v2-sync-sender.maxpat"));
cpSync(resolve(sourceDir, "v2_sync_sender.js"), resolve(outputDir, "v2_sync_sender.js"));
cpSync(resolve(root, "max-for-live", "README.md"), resolve(outputDir, "README.md"));

const patchBytes = readFileSync(maxpatPath);
const header = Buffer.alloc(32);
header.write("ampf", 0, "ascii");
header.writeUInt32LE(4, 4);
header.write("aaaa", 8, "ascii");
header.write("meta", 12, "ascii");
header.writeUInt32LE(4, 16);
header.writeUInt32LE(7, 20);
header.write("ptch", 24, "ascii");
header.writeUInt32LE(patchBytes.length, 28);

writeFileSync(resolve(outputDir, amxdName), Buffer.concat([header, patchBytes]));

writeFileSync(
  resolve(outputDir, "manifest.json"),
  JSON.stringify(
    {
      name: "v2-sync-sender",
      version: "0.1.0",
      host: "127.0.0.1",
      port: 7777,
      files: [amxdName, "v2-sync-sender.maxpat", "v2_sync_sender.js", "README.md"]
    },
    null,
    2
  )
);

console.log(`Packaged Max for Live sender to ${outputDir}`);
