// Vite dev-server launcher with lifecycle ownership.
//
// Problem: vite orphans on Windows leave the dev port bound for minutes after
// the parent shell exits, then `npm run tauri dev` aborts with "port in use".
//
// Solution: a single class that treats the port as the lock, reconciles any
// prior instance that is clearly ours, and installs teardown handlers so we
// never leak forward. See also the user's global port-management rules.

import { spawn, spawnSync } from "node:child_process";
import net from "node:net";
import process from "node:process";

const DEFAULT_PORT = 9120;
const PORT = Number(process.env.V2_VITE_PORT) || DEFAULT_PORT;
const HOST = "127.0.0.1";
const RELEASE_TIMEOUT_MS = 5000;
const RELEASE_POLL_MS = 150;

// Regexes that identify a process as a vite/npm-dev owner. We refuse to kill
// anything that doesn't match one of these — better to surface a stranger's
// PID than to terminate an unrelated process.
const OWNED_COMMAND_PATTERNS = [
  /vite[\\/].*\.js/i,
  /\bvite(\.exe|\.cmd)?\b/i,
  /\bnpm\b.*\brun\b.*\bdev\b/i,
  /node\b.*\bvite\b/i
];

class ViteChild {
  constructor({ port, host }) {
    this.port = port;
    this.host = host;
    this.child = null;
    this._teardownInstalled = false;
    this._shuttingDown = false;
  }

  async start() {
    await this.reconcileLeak();
    await this.assertPortFree();
    this._installTeardown();
    this._spawn();
  }

  async reconcileLeak() {
    const holderPid = this._findPortHolder();
    if (!holderPid) return;

    const cmd = this._getCommandLine(holderPid);
    if (!this._looksOwned(cmd)) {
      throw new Error(
        `port ${this.port} is held by PID ${holderPid} but its command line ` +
          `does not look like a vite/npm-dev instance we own:\n  ${cmd || "<unavailable>"}\n` +
          `Refusing to kill. Free the port manually or set V2_VITE_PORT.`
      );
    }

    console.log(`[dev-vite] reconciling stale vite owner PID ${holderPid}`);
    this._killTree(holderPid);
    await this._waitForPortRelease();
  }

  async assertPortFree() {
    await new Promise((resolve, reject) => {
      const probe = net.createServer();
      probe.once("error", (err) => {
        reject(
          new Error(
            `port ${this.port} is still in use after reconciliation: ${err.code || err.message}`
          )
        );
      });
      probe.listen(this.port, this.host, () => {
        probe.close(() => resolve());
      });
    });
  }

  _spawn() {
    const env = { ...process.env, V2_VITE_PORT: String(this.port) };
    // shell:true is required on Windows to find `vite` via the npm shim.
    this.child = spawn("npx", ["vite"], {
      stdio: "inherit",
      env,
      shell: true,
      windowsHide: false
    });

    this.child.on("exit", (code, signal) => {
      if (this._shuttingDown) return;
      const exitCode = code ?? (signal ? 1 : 0);
      process.exit(exitCode);
    });

    this.child.on("error", (err) => {
      console.error(`[dev-vite] failed to spawn vite: ${err.message}`);
      process.exit(1);
    });

    console.log(`[dev-vite] vite launched on http://${this.host}:${this.port}`);
  }

  stop() {
    if (this._shuttingDown) return;
    this._shuttingDown = true;
    if (!this.child || this.child.exitCode !== null) return;
    this._killTree(this.child.pid);
  }

  _installTeardown() {
    if (this._teardownInstalled) return;
    this._teardownInstalled = true;

    const handler = (signal) => {
      console.log(`[dev-vite] received ${signal}, stopping vite`);
      this.stop();
      process.exit(signal === "SIGINT" ? 130 : 0);
    };

    process.on("SIGINT", () => handler("SIGINT"));
    process.on("SIGTERM", () => handler("SIGTERM"));
    process.on("SIGHUP", () => handler("SIGHUP"));
    process.on("beforeExit", () => this.stop());
    process.on("uncaughtException", (err) => {
      console.error("[dev-vite] uncaught exception:", err);
      this.stop();
      process.exit(1);
    });
  }

  _findPortHolder() {
    const { stdout } = spawnSync("netstat", ["-ano", "-p", "TCP"], {
      encoding: "utf8",
      windowsHide: true
    });
    if (!stdout) return null;
    const needle = `${this.host}:${this.port}`;
    for (const line of stdout.split(/\r?\n/)) {
      if (!line.includes("LISTENING")) continue;
      if (!line.includes(needle)) continue;
      const parts = line.trim().split(/\s+/);
      const pid = Number(parts[parts.length - 1]);
      if (Number.isFinite(pid) && pid > 0) return pid;
    }
    return null;
  }

  _getCommandLine(pid) {
    const ps = spawnSync(
      "powershell.exe",
      [
        "-NoProfile",
        "-Command",
        `(Get-CimInstance Win32_Process -Filter "ProcessId=${pid}").CommandLine`
      ],
      { encoding: "utf8", windowsHide: true }
    );
    return (ps.stdout || "").trim();
  }

  _looksOwned(commandLine) {
    if (!commandLine) return false;
    return OWNED_COMMAND_PATTERNS.some((re) => re.test(commandLine));
  }

  _killTree(pid) {
    spawnSync("taskkill", ["/PID", String(pid), "/T", "/F"], {
      stdio: "ignore",
      windowsHide: true
    });
  }

  async _waitForPortRelease() {
    const deadline = Date.now() + RELEASE_TIMEOUT_MS;
    while (Date.now() < deadline) {
      if (!this._findPortHolder()) return;
      await new Promise((r) => setTimeout(r, RELEASE_POLL_MS));
    }
    throw new Error(
      `port ${this.port} did not release within ${RELEASE_TIMEOUT_MS}ms after kill-tree`
    );
  }
}

const vite = new ViteChild({ port: PORT, host: HOST });
vite.start().catch((err) => {
  console.error(`[dev-vite] ${err.message}`);
  process.exit(1);
});
