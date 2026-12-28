/** Logins that may start a run, by opening a PR, marking it ready or labelling it. Everyone else starts nothing. */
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
} satisfies Record<string, TaskSettings>;
