#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const INVARIANTS_DIR = path.join(ROOT, "formal", "invariants");
const Z3_BIN = process.env.Z3_BIN || "/opt/homebrew/bin/z3";
const STRICT_UNSAT = process.argv.includes("--strict-unsat");

function parseMetadata(content) {
  const expectedMatch = content.match(/^;\s*Expected:\s*(unsat|sat)\b(.*)$/im);
  const invMatch = content.match(/^;\s*Invariant:\s*(.+)$/im);
  const expected = expectedMatch ? expectedMatch[1].toLowerCase() : "unsat";
  const note = expectedMatch ? expectedMatch[2].trim() : "";
  const title = invMatch ? invMatch[1].trim() : "";
  return { expected, note, title };
}

function runZ3(filePath) {
  const start = performance.now();
  let stdout = "";
  let stderr = "";
  let exitCode = 0;
  try {
    stdout = execFileSync(Z3_BIN, ["-smt2", filePath], {
      encoding: "utf8",
      timeout: 30_000,
      maxBuffer: 4 * 1024 * 1024,
    });
  } catch (err) {
    exitCode = typeof err.status === "number" ? err.status : 1;
    stdout = err.stdout ? String(err.stdout) : "";
    stderr = err.stderr ? String(err.stderr) : String(err.message ?? err);
  }
  const elapsedMs = Math.round(performance.now() - start);
  const combined = `${stdout}\n${stderr}`.trim();
  const lines = combined.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const errors = lines.filter((l) => l.startsWith("(error"));
  const verdict = lines.find((l) => l === "unsat" || l === "sat" || l === "unknown") ?? "error";
  return { verdict, errors, exitCode, elapsedMs, output: combined };
}

if (!fs.existsSync(INVARIANTS_DIR)) {
  console.error(`Missing directory: ${INVARIANTS_DIR}`);
  process.exit(1);
}

const files = fs
  .readdirSync(INVARIANTS_DIR)
  .filter((f) => f.endsWith(".smt2"))
  .sort();

if (files.length === 0) {
  console.error(`No .smt2 files found in ${INVARIANTS_DIR}`);
  process.exit(1);
}

const rows = [];
let failures = 0;
let provedCount = 0;
let counterexampleCount = 0;

for (const file of files) {
  const fullPath = path.join(INVARIANTS_DIR, file);
  const content = fs.readFileSync(fullPath, "utf8");
  const { expected, title } = parseMetadata(content);
  const res = runZ3(fullPath);

  const hasError = res.errors.length > 0 || res.verdict === "error" || res.verdict === "unknown";
  const matches = !hasError && res.verdict === expected;
  if (!matches || (STRICT_UNSAT && res.verdict !== "unsat")) {
    failures += 1;
  }
  if (!hasError && res.verdict === "unsat") provedCount += 1;
  if (!hasError && res.verdict === "sat") counterexampleCount += 1;

  const statusLabel = hasError
    ? "ERROR"
    : res.verdict === "unsat"
      ? expected === "unsat"
        ? "PROVED (unsat)"
        : "UNEXPECTED unsat"
      : expected === "sat"
        ? "COUNTEREXAMPLE (sat)"
        : "UNEXPECTED sat";

  rows.push({
    file,
    title,
    expected,
    actual: res.verdict,
    statusLabel,
    elapsedMs: res.elapsedMs,
    errors: res.errors,
    matches,
  });
}

const colFile = Math.max(36, ...rows.map((r) => r.file.length));
const colExp = 8;
const colAct = 8;
const colStat = 22;

const pad = (s, n) => String(s).padEnd(n, " ");
const header = `${pad("Invariant (.smt2)", colFile)} | ${pad("Expected", colExp)} | ${pad("Z3", colAct)} | ${pad("Status", colStat)} | Time`;
console.log(header);
console.log("-".repeat(header.length + 6));
for (const r of rows) {
  console.log(
    `${pad(r.file, colFile)} | ${pad(r.expected, colExp)} | ${pad(r.actual, colAct)} | ${pad(r.statusLabel, colStat)} | ${r.elapsedMs}ms`,
  );
  if (r.errors.length > 0) {
    for (const err of r.errors) {
      console.log(`   -> Z3 error: ${err}`);
    }
  }
}

console.log("-".repeat(header.length + 6));
console.log(
  `Total: ${rows.length} | Proved (unsat): ${provedCount} | Documented counterexamples (sat): ${counterexampleCount} | Mismatches/Errors: ${failures}`,
);

process.exit(failures > 0 ? 1 : 0);
