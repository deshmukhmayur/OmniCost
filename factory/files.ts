import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { Review } from "./review.ts";
import type { ReworkEnd } from "./rework-comment.ts";
import type { ReworkResult } from "./rework.ts";

/** The checkout this script runs from: `main` in the factory's workflows. */
export const repoDir = resolve(import.meta.dirname, "..");

/** Where the workflow's steps hand work to each other, outside the checkout. */
const handoffDir = join(env("RUNNER_TEMP"), "factory");
export const prRefFile = join(handoffDir, "pr-ref.json");
export const reviewFile = join(handoffDir, "review.json");
/** What a rework run has come to so far. */
export const reworkFile = join(handoffDir, "rework.json");
export const agentLogFile = join(handoffDir, "agent.log");
/** The only directory the sandbox sees. */
export const workspaceDir = join(handoffDir, "workspace");
/** The PR's files for the gate's container. */
export const gateDir = join(handoffDir, "gate");

/** The PR and the commit a run works on. */
export interface PrRef {
  readonly number: number;
  readonly headSha: string;
  /** The PR's branch. */
  readonly headRef: string;
  /** The description when the run started. */
  readonly description: string;
  /** Changed files that a human has to read. */
  readonly protectedPaths: readonly string[];
}

export const readPrRef = (): PrRef => JSON.parse(readFileSync(prRefFile, "utf8"));
export const readRework = (): ReworkResult | ReworkEnd => JSON.parse(readFileSync(reworkFile, "utf8"));
export const readReview = (): Review => JSON.parse(readFileSync(reviewFile, "utf8"));

export function env(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set`);
  return value;
}

/** This attempt of the workflow run, for people to open. */
export const runUrl = () =>
  `${env("GITHUB_SERVER_URL")}/${env("GITHUB_REPOSITORY")}/actions/runs/${env("GITHUB_RUN_ID")}/attempts/${env("GITHUB_RUN_ATTEMPT")}`;
