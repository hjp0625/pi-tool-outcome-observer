import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const packageDir = fileURLToPath(new URL(".", import.meta.url));
const commit = "faac585884ae2c013a6b1400f3e9e77f10b34bac";
const tag = "v1.6.0";
const registry = "--registry=https://registry.npmjs.org";
const releaseFile = "earendil-works-pi-ai-1.6.0.tgz";
const releaseSha256 = "d68312ec574bc959cb7fee26da4f4876d067aed9bbbe76e876359e60d2294747";
const runDir = mkdtempSync(join(packageDir, "replay-"));
const repo = join(runDir, "pi");
const trace = join(runDir, "trace");
const agent = join(repo, "packages", "agent");
const codingAgent = join(repo, "packages", "coding-agent");
const suite = join(codingAgent, "test", "suite");
const results = {};
mkdirSync(trace);

function run(name, command, args, cwd = repo, extraEnv = {}, expectedStatus = 0) {
	console.log(`[${name}] ${command} ${args.join(" ")}`);
	// Windows npm is a .cmd shim. All arguments at the npm call sites are fixed literals.
	const useShell = command === "npm" && process.platform === "win32";
	const invoked = useShell ? [command, ...args].join(" ") : command;
	const result = spawnSync(invoked, useShell ? [] : args, {
		cwd,
		env: { ...process.env, NO_COLOR: "1", FORCE_COLOR: "0", PI_OFFLINE: "1", ...extraEnv },
		shell: useShell,
		encoding: "utf8",
		maxBuffer: 32 * 1024 * 1024,
	});
	const output = [result.stdout, result.stderr, result.error?.message].filter(Boolean).join("\n");
	const safeOutput = output.replaceAll(runDir, "<replay>").replaceAll(runDir.replaceAll("\\", "/"), "<replay>");
	writeFileSync(join(trace, `${name}.log`), safeOutput);
	results[name] = { command: [command, ...args], exitCode: result.status, expectedStatus };
	writeFileSync(join(trace, "exit-codes.json"), JSON.stringify(results, null, 2) + "\n");
	if (result.status !== expectedStatus) {
		throw new Error(`Unexpected exit code ${result.status}; see trace/${name}.log`);
	}
	return output;
}

const vitest = "../../node_modules/vitest/dist/cli.js";
const sessionCases = [
	"test/suite/agent-session-model-extension.test.ts",
	"test/suite/regressions/8935-parallel-preflight-abort.test.ts",
];
const courseCase = "test/suite/tool-outcome-observer.test.ts";

try {
	run("clone", "git", ["clone", "--depth", "1", "--branch", tag, "https://github.com/earendil-works/pi.git", "pi"], runDir);
	const head = run("commit", "git", ["rev-parse", "HEAD"]).trim();
	if (head !== commit) throw new Error(`Expected ${commit}, received ${head}`);
	const lock = createHash("sha256").update(readFileSync(join(repo, "package-lock.json"))).digest("hex");
	if (lock !== "c4d229ab0a1a17106c4d570f18e8406762cf0c706c21c4d07d91167d16ef535a") {
		throw new Error("Unexpected Pi lockfile digest");
	}

	run("setup", "npm", ["ci", "--ignore-scripts", "--no-audit", "--no-fund", registry]);
	run("upstream-agent-loop", process.execPath, [vitest, "--run", "test/agent-loop.test.ts", "--reporter=dot"], agent);
	run("build-schema", "npm", ["run", "build", "--workspace=@earendil-works/pi-schema"]);
	run("release-pack", "npm", ["pack", "@earendil-works/pi-ai@1.6.0", "--ignore-scripts", "--json", registry], runDir);
	const releaseDigest = createHash("sha256").update(readFileSync(join(runDir, releaseFile))).digest("hex");
	if (releaseDigest !== releaseSha256) throw new Error("Unexpected pi-ai release digest");
	run("release-extract", "tar", ["-xf", releaseFile, "package/dist/providers/data"], runDir);
	cpSync(join(runDir, "package", "dist", "providers", "data"),
		join(repo, "packages", "ai", "src", "providers", "data"), { recursive: true });
	run("model-data-check", "npm", ["--prefix", "packages/ai", "run", "check:model-data"]);
	run("upstream-session", process.execPath, [vitest, "--run", ...sessionCases, "--reporter=dot"], codingAgent);

	copyFileSync(join(packageDir, "tests", "tool-outcome-observer.test.ts"), join(suite, "tool-outcome-observer.test.ts"));
	copyFileSync(join(packageDir, "fixtures", "tool-outcome-fixture.json"), join(suite, "tool-outcome-fixture.json"));
	copyFileSync(join(packageDir, "patch", "01-observer-before.patch"), join(repo, "observer-before.patch"));
	copyFileSync(join(packageDir, "patch", "02-observe-terminal.patch"), join(repo, "observe-terminal.patch"));
	run("apply-before", "git", ["apply", "observer-before.patch"]);
	const before = join(trace, "before");
	mkdirSync(before);
	const failed = run("before", process.execPath, [vitest, "--run", courseCase, "--reporter=verbose"],
		codingAgent, { PI_COURSE_TRACE_DIR: before }, 1);
	const missing = JSON.parse(readFileSync(join(before, "missing.json"), "utf8"));
	if (!/1 failed\s*\|\s*5 passed/.test(failed) || !failed.includes("expected [] to deeply equal")
		|| missing.executions !== 0 || missing.outcomes.length !== 0 || missing.end[0]?.isError !== true) {
		throw new Error("The unpatched test did not reproduce the expected missing observation");
	}
	run("apply-after", "git", ["apply", "observe-terminal.patch"]);
	const after = join(trace, "after");
	mkdirSync(after);
	run("after", process.execPath, [vitest, "--run", courseCase, ...sessionCases, "--reporter=verbose"],
		codingAgent, { PI_COURSE_TRACE_DIR: after });
	if (process.argv.includes("--check")) run("pi-check", "npm", ["run", "check"]);
	console.log(`Results: ${trace}`);
} catch (error) {
	console.error(error.message);
	console.error(`Logs: ${trace}`);
	process.exitCode = 1;
}
