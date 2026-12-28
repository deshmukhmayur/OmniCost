#!/usr/bin/env bash
#
# The last step of moving the factory's secrets into their environment: deletes
# the old repository secrets, which every branch can read. It deletes nothing
# until both are in the environment and a review and a rework have worked with
# them there. See factory/README.md.

set -euo pipefail

confirm() {
  local reply=""
  printf '  ? %s [y/N] ' "$1"
  read -r reply || true
  [[ "$reply" =~ ^[Yy] ]]
}
stop() { printf '  ⚠ %s\n  Nothing was deleted.\n' "$1" >&2; exit 1; }

# named_since REPO WORKFLOW prints when `main` last got a new version of a
# workflow. Fails if that version doesn't use the environment.
named_since() {
  local path=".github/workflows/$2" sha
  gh api "repos/$1/contents/$path?ref=main" -H "Accept: application/vnd.github.raw+json" |
    grep -E "^      name: $FACTORY_ENVIRONMENT\$" >/dev/null || return 1
  sha=$(gh api "repos/$1/commits?path=$path&sha=main&per_page=1" --jq '.[0].sha')
  # A commit can be older than the merge that brought it to `main`.
  gh api "repos/$1/commits/$sha/pulls" --jq '[.[].merged_at // empty] | max // empty' | grep . ||
    gh api "repos/$1/commits/$sha" --jq .commit.committer.date
}

# worked REPO WORKFLOW SINCE STEP prints a run that started after SINCE and in
# which STEP succeeded. A run that decided to do nothing succeeds too, but skips it.
worked() {
  local id url
  while read -r id url; do
    if gh api "repos/$1/actions/runs/$id/jobs" --jq '.jobs[].steps[] | select(.conclusion == "success") | .name' | grep -Fx "$4" >/dev/null; then
      printf '%s\n' "$url"
      return
    fi
  done < <(gh api "repos/$1/actions/workflows/$2/runs?per_page=30&status=completed" --jq ".workflow_runs[] | select(.created_at > \"$3\") | \"\(.id) \(.html_url)\"")
  return 1
}

main() {
  cd "$(dirname "${BASH_SOURCE[0]}")/.."
  # shellcheck source=scripts/factory-environment.sh
  source scripts/factory-environment.sh

  local token="CLAUDE_CODE_OAUTH_TOKEN" key="FACTORY_APP_PRIVATE_KEY"
  local repo name rules date changed run since="" old=()

  repo=$(gh repo view --json nameWithOwner,viewerCanAdminister --jq 'select(.viewerCanAdminister) | .nameWithOwner') || repo=""
  [[ -n "$repo" ]] || stop "This needs the gh CLI, logged in as an admin of the repo: gh auth login"

  for name in "$token" "$key"; do
    if has_repository_secret "$repo" "$name"; then old+=("$name"); fi
  done
  if (( ! ${#old[@]} )); then
    printf '  %s has no old factory secrets, so there is nothing to do.\n' "$repo"
    return
  fi

  rules=$(environment_rules "$repo") || stop "There is no environment \"$FACTORY_ENVIRONMENT\". Run the setup scripts first."
  [[ "$rules" == "branch main" ]] || stop "The environment is not limited to main. Run a setup script to correct it."
  for name in "$token" "$key"; do
    date=$(environment_secret_date "$repo" "$name")
    [[ -n "$date" ]] || stop "$name is not in the environment. Run its setup script first."
    printf '  ✓ %s is in the environment, set %s\n' "$name" "$date"
    if [[ "$date" > "$since" ]]; then since="$date"; fi
  done

  # GitHub uses the environment's secret when both exist, so a run that started
  # after all of this used the new ones.
  for name in factory-review.yml factory-rework.yml; do
    changed=$(named_since "$repo" "$name") || stop "$name on main does not use the environment yet. Merge that first."
    if [[ "$changed" > "$since" ]]; then since="$changed"; fi
  done
  run=$(worked "$repo" factory-review.yml "$since" "Run the agent") ||
    stop "No review has worked with the new secrets yet (since $since)."
  printf '  ✓ A review worked with them: %s\n' "$run"
  run=$(worked "$repo" factory-rework.yml "$since" "Push the commit") ||
    stop "No rework has pushed a commit with the new secrets yet (since $since)."
  printf '  ✓ A rework worked with them: %s\n' "$run"

  confirm "Delete these repository secrets of $repo: ${old[*]}?" || stop "Stopped."
  for name in "${old[@]}"; do
    gh secret delete "$name" --repo "$repo"
  done
  printf '  Done. The old values still work until you revoke them: delete the App'\''s\n'
  printf '  older key (App settings → Credentials → Key pairs), but not the one you just made.\n'
}

main "$@"; exit
