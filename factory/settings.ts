/**
 * Logins whose PRs the factory works on, and who may start a run on one. Only
 * its own workflows can do so too, by dispatch (next-action.ts). The factory's GitHub App is left out on
 * purpose: it only pushes, and a push starts no factory run.
 */
export const trustedLogins: readonly string[] = ["deshmukhmayur"];

export interface TaskSettings {
  readonly agent: "claude-code";
  readonly model: string;
  /** Agent turns before the run is stopped and counted as failed. */
  readonly maxTurns: number;
  /** Wall-clock limit on the agent, inside the workflow job's own limit. */
  readonly timeoutMinutes: number;
}

/** The one place that says which agent and model each task uses. */
export const tasks = {
  review: {
    agent: "claude-code",
    model: "claude-opus-5-6",
    maxTurns: 60,
    timeoutMinutes: 20,
  },
  /** Both limits are for one try. */
  rework: {
    agent: "claude-code",
    model: "claude-opus-5-6",
    maxTurns: 60,
    timeoutMinutes: 15,
  },
} satisfies Record<string, TaskSettings>;

/** How rework uses the gate. The workflow job's time limit has to cover every try. */
export const gate = {
  /** How often the agent may try to get past it. */
  tries: 3,
  timeoutMinutes: 8,
};
