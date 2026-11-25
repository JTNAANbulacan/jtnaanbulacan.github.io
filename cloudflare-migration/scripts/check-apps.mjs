import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

const files = [
  "worship-team-hub/portal/index.html",
  "worship-team-hub/index.html",
  "presenter/index.html"
];
for (const file of files) {
  const html = fs.readFileSync(file, "utf8");
  if (/supabase\.co|esm\.sh\/@supabase|storage\.supabase\.co/i.test(html)) {
    throw new Error("Legacy Supabase endpoint reference remains in " + file);
  }
  const scripts = [...html.matchAll(/<script\b[^>]*type=["']module["'][^>]*>([\s\S]*?)<\/script>/gi)];
  if (!scripts.length) throw new Error("No module script found in " + file);
  for (let i = 0; i < scripts.length; i++) {
    const temp = path.join(os.tmpdir(), "jtnaan-" + process.pid + "-" + i + ".mjs");
    fs.writeFileSync(temp, scripts[i][1], "utf8");
    const result = spawnSync(process.execPath, ["--check", temp], { encoding: "utf8" });
    fs.rmSync(temp, { force: true });
    if (result.status !== 0) {
      throw new Error("JavaScript syntax failed in " + file + " module " + (i + 1) + ":\n" + result.stderr);
    }
  }
  console.log("Verified " + file + ": " + scripts.length + " module script(s), no Supabase endpoints.");
}
