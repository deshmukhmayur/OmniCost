import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { Review } from "./review.ts";

/** The checkout this script runs from: always `main` in the review workflow. */
export const repoDir = resolve(import.meta.dirname, "..");

/** Where the workflow's steps hand work to each other, outside the checkout. */
const handoffDir = join(env("RUNNER_TEMP"), "factory");
export const contextFile = join(handoffDir, "context.json");
export const reviewFile = join(handoffDir, "review.json");
export const agentLogFile = join(handoffDir, "agent.log");
/** The only directory the sandbox sees. */
export const workspaceDir = join(handoffDir, "workspace");

/** What the first step learned about the PR. */
export interface Context {
  readonly number: number;
  readonly headSha: string;
}

export const readContext = (): Context => JSON.parse(readFileSync(contextFile, "utf8"));
export const readReview = (): Review => JSON.parse(readFileSync(reviewFile, "utf8"));

export function env(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set`);
  return value;
}
