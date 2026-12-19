import fs from "node:fs/promises";
import { spawn } from "node:child_process";
const pkg = JSON.parse(await fs.readFile("package.json")),
  allFiles = pkg.scripts.test
    .split(/\s+/)
    .filter((x) => x.endsWith(".test.mjs"));
const label = process.argv[2] || "current",
  dir = (process.env.OFMP_SUITE_OUTPUT||".desktop-test/smart-style-2026-10-28")+"/suite-" + label;
await fs.mkdir(dir, { recursive: true });
const refresh = process.argv.slice(3);
if (refresh.some((f) => !allFiles.includes(f)))
  throw Error("Unknown test file");
const files = refresh.length ? refresh : allFiles;
let next = 0;
const rows = refresh.length
  ? JSON.parse(await fs.readFile(dir + "/results.json")).filter(
      (r) => !refresh.includes(r.file),
    )
  : [];
async function worker() {
  while (next < files.length) {
    const file = files[next++],
      start = performance.now(),
      result = await new Promise((resolve) => {
        const p = spawn(process.execPath, ["--test", file], {
          env: { ...process.env, OFMP_TEST_STYLE: label },
          windowsHide: true,
        });
        let out = "";
        p.stdout.on("data", (v) => (out += v));
        p.stderr.on("data", (v) => (out += v));
        const timer = setTimeout(() => p.kill(), 600000);
        p.on("close", (code) => {
          clearTimeout(timer);
          resolve({ code, out });
        });
      });
    await fs.writeFile(
      dir + "/" + file.replaceAll("/", "_") + ".txt",
      result.out,
    );
    const num = (key) =>
      Number(
        result.out.match(new RegExp("^# " + key + " (\\d+)", "m"))?.[1] || 0,
      );
    const row = {
      file,
      code: result.code,
      pass: num("pass"),
      fail: num("fail"),
      skipped: num("skipped"),
      ms: Math.round(performance.now() - start),
    };
    rows.push(row);
    console.log(JSON.stringify(row));
    await fs.writeFile(dir + "/results.json", JSON.stringify(rows, null, 2));
  }
}
await Promise.all([worker(), worker()]);
const total = {
  files: rows.length,
  pass: rows.reduce((s, r) => s + r.pass, 0),
  fail: rows.reduce((s, r) => s + r.fail, 0),
  skipped: rows.reduce((s, r) => s + r.skipped, 0),
  failedFiles: rows.filter((r) => r.code !== 0).map((r) => r.file),
};
await fs.writeFile(dir + "/summary.json", JSON.stringify(total, null, 2));
console.log(JSON.stringify(total));
if (total.failedFiles.length) process.exitCode = 1;
