#!/usr/bin/env node
// Print recent lines from runtime.log + m4l.log merged by timestamp.
// Usage: node tools/tail-logs.mjs [N]   (defaults to 80)

import { existsSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const N = Number.parseInt(process.argv[2] ?? "80", 10);
const dir = join(tmpdir(), "abletonvisual");
const runtimePath = join(dir, "runtime.log");
const m4lPath = join(dir, "m4l.log");

function readLines(path, tag) {
  if (!existsSync(path)) {
    return [];
  }
  const raw = readFileSync(path, "utf8");
  const lines = raw.split(/\r?\n/).filter((line) => line.trim().length > 0);
  return lines.flatMap((line) => {
    try {
      const entry = JSON.parse(line);
      return [{ ...entry, __tag: tag }];
    } catch {
      return [{ t: "", level: "raw", source: tag, message: line, __tag: tag }];
    }
  });
}

const entries = [...readLines(runtimePath, "app"), ...readLines(m4lPath, "m4l")];
entries.sort((a, b) => (a.t ?? "").localeCompare(b.t ?? ""));
const tail = entries.slice(-N);

const colors = {
  reset: "\x1b[0m",
  info: "\x1b[36m",
  warn: "\x1b[33m",
  error: "\x1b[31m",
  debug: "\x1b[90m",
  raw: "\x1b[90m"
};

for (const entry of tail) {
  const color = colors[entry.level] ?? colors.info;
  const tag = entry.__tag === "m4l" ? "m4l" : "app";
  const time = (entry.t ?? "").slice(11, 23);
  console.log(
    `${colors.debug}${time}${colors.reset} ${color}${entry.level.padEnd(5)}${colors.reset} ${tag}/${entry.source ?? "-"}: ${entry.message ?? ""}`
  );
}
