// Behaviour test for the documented `npm run start` command: the built Worker
// must serve pages locally. It previously returned 500 for every route because
// the Node `vinext start` server passes no Cloudflare bindings to the Worker.
// Local only: no Supabase project, credentials or hosted service is contacted.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { readFile } from "node:fs/promises";
import net from "node:net";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));

function freePort() {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });
}

test("npm run start serves the built application on loopback", { timeout: 120_000 }, async () => {
  const scripts = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8")).scripts;
  const port = await freePort();
  const origin = `http://127.0.0.1:${port}`;
  // Run the exact script text from package.json, as `npm run start -- --port N` would.
  const child = spawn(`${scripts.start} --port ${port}`, {
    cwd: root,
    shell: true,
    detached: true,
    stdio: ["ignore", "pipe", "pipe"],
    env: { ...process.env, PATH: `${root}node_modules/.bin:${process.env.PATH}` },
  });
  let output = "";
  try {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`start did not become ready\n${output}`)), 90_000);
      const watch = (chunk) => {
        output += chunk;
        if (output.includes(`Ready on ${origin}`)) {
          clearTimeout(timer);
          resolve();
        }
      };
      child.stdout.on("data", watch);
      child.stderr.on("data", watch);
      child.once("exit", (code) => {
        clearTimeout(timer);
        reject(new Error(`start exited with ${code}\n${output}`));
      });
    });

    for (const path of ["/", "/login", "/audit"]) {
      const response = await fetch(origin + path, { redirect: "manual" });
      assert.equal(response.status, 200, `${path} should render`);
      assert.match(response.headers.get("content-type") || "", /^text\/html/);
    }

    // Protected portals still refuse a signed-out visitor.
    for (const path of ["/team/audits", "/client/dashboard", "/account/security"]) {
      const response = await fetch(origin + path, { redirect: "manual" });
      assert.equal(response.status, 307, `${path} should redirect to login`);
      const location = new URL(response.headers.get("location") || "", origin);
      assert.equal(location.origin, origin);
      assert.equal(location.pathname, "/login");
      assert.equal(location.searchParams.get("return_to"), path);
    }
  } finally {
    await new Promise((resolve) => {
      if (child.exitCode !== null) return resolve();
      child.once("exit", resolve);
      try {
        process.kill(-child.pid, "SIGTERM");
      } catch {
        resolve();
      }
    });
  }
});
