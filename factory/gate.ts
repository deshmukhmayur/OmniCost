import { execFileSync, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { rmSync } from "node:fs";
import { join } from "node:path";
import { hardening } from "./sandbox.ts";
import { writeFullTree } from "./snapshot.ts";

export interface GateResult {
  readonly passed: boolean;
  /** The end of what it printed. The PR's own code can write anything here. */
  readonly output: string;
}

/** Docker's own exit codes: the gate did not get to run. */
const NOT_RUN = new Set([125, 126, 127]);
const MAX_OUTPUT = 20_000;

/**
 * Runs `main`'s gate script on a tree of the PR in a container of its own.
 * This executes the PR's code, so the container gets no environment and no
 * credential, and it works on a copy: nothing it does comes back but its
 * output and whether it passed.
 */
export async function runGate(options: {
  readonly engine: "docker" | "podman";
  readonly image: string;
  readonly engineArgs?: readonly string[];
  /** The trusted checkout, which also holds the tree. */
  readonly repoDir: string;
  readonly tree: string;
  /** Where to put the files for the container. Emptied first and removed after. */
  readonly dir: string;
  readonly timeoutMinutes: number;
}): Promise<GateResult> {
  const { engine, dir, repoDir } = options;
  const name = `factory-gate-${randomBytes(6).toString("hex")}`;
  // The engine's client doesn't pass its environment on, but it needs none of ours either.
  const env = Object.fromEntries(
    ["PATH", "HOME", "XDG_RUNTIME_DIR", "DOCKER_HOST"].flatMap((key) => (process.env[key] ? [[key, process.env[key]]] : [])),
  );
  // `main`'s script, so that an agent can't get past the gate by editing it.
  const script = [
    "cp -R /src /tmp/pr",
    "rm -rf /tmp/pr/scripts/gate.sh",
    "mkdir -p /tmp/pr/scripts",
    "cp /gate.sh /tmp/pr/scripts/gate.sh",
    "exec bash /tmp/pr/scripts/gate.sh",
  ].join(" && ");
  const args = [
    ...["run", "--rm", "--name", name, "--entrypoint", "bash"],
    ...hardening.capDrop.map((capability) => `--cap-drop=${capability}`),
    ...hardening.runArgs,
    `--pids-limit=${hardening.pidsLimit}`,
    ...["--volume", `${dir}:/src:ro`, "--volume", `${join(repoDir, "scripts/gate.sh")}:/gate.sh:ro`],
    ...(options.engineArgs ?? []),
    ...[options.image, "-c", script],
  ];
  rmSync(dir, { recursive: true, force: true });
  try {
    writeFullTree(repoDir, options.tree, dir);
    let output = "";
    let timedOut = false;
    const code = await new Promise<number | null>((done, fail) => {
      const child = spawn(engine, args, { env, stdio: ["ignore", "pipe", "pipe"] });
      const timer = setTimeout(() => {
        timedOut = true;
        // Killing the client would leave the container running.
        try {
          execFileSync(engine, ["rm", "--force", name], { env, stdio: "ignore" });
        } catch {
          child.kill("SIGKILL");
        }
      }, options.timeoutMinutes * 60_000);
      for (const stream of [child.stdout, child.stderr]) {
        stream.setEncoding("utf8").on("data", (chunk: string) => (output = (output + chunk).slice(-MAX_OUTPUT)));
      }
      child.on("error", (error) => (clearTimeout(timer), fail(error)));
      child.on("close", (status) => (clearTimeout(timer), done(status)));
    });
    if (timedOut) return { passed: false, output: `${output}\nThe gate did not finish within ${options.timeoutMinutes} minutes.` };
    if (code === null || NOT_RUN.has(code)) throw new Error(`The gate's container did not run (${code}): ${output}`);
    return { passed: code === 0, output };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
