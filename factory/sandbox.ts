import type { DockerOptions } from "@ai-hero/sandcastle/sandboxes/docker";

/** Docker limits every agent container runs under. */
export const hardening = {
  capDrop: ["ALL"],
  runArgs: ["--security-opt", "no-new-privileges"],
  pidsLimit: 512,
} satisfies DockerOptions;
