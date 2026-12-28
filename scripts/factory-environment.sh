# shellcheck shell=bash
#
# Sourced by the factory's setup scripts, and not run by itself. The factory's
# secrets live in a GitHub Actions environment that only runs on `main` may use,
# so a workflow on another branch can't read them. See factory/README.md.

# The review and rework workflows name it too.
FACTORY_ENVIRONMENT="factory"

# environment_rules REPO prints what guards the environment: its deployment
# branch rules, one per line, and any other protection rule. Fails if there is
# no such environment.
environment_rules() {
  local path="repos/$1/environments/$FACTORY_ENVIRONMENT" found
  # Each kind of rule is listed in protection_rules. `branch_policy` only says
  # that branches are limited, so what it allows is read separately.
  found=$(gh api "$path" --jq '
    (.protection_rules[] | select(.type != "branch_policy") | .type),
    (if .deployment_branch_policy == null then "any branch"
     elif .deployment_branch_policy.protected_branches then "protected branches"
     else "selected" end)' 2>/dev/null) || return 1
  if [[ "$found" == *selected ]]; then
    printf '%s' "${found%selected}"
    gh api --paginate "$path/deployment-branch-policies" --jq '.branch_policies[] | "\(.type) \(.name)"'
  else
    printf '%s\n' "$found"
  fi
}

# protect_environment REPO makes sure the environment exists and lets in runs on
# `main` only, without waiting for anyone. A job that names a missing
# environment makes GitHub create it with no rule, so an existing one is
# corrected too. Fails unless GitHub then reports exactly that rule.
protect_environment() {
  local repo="$1" wanted="branch main" rules id
  local path="repos/$repo/environments/$FACTORY_ENVIRONMENT"
  if rules=$(environment_rules "$repo"); then
    if [[ "$rules" == "$wanted" ]]; then
      printf '  The environment "%s" exists and accepts runs on main only.\n' "$FACTORY_ENVIRONMENT"
      return
    fi
    printf '  The environment "%s" exists, but its rules are not "main only":\n' "$FACTORY_ENVIRONMENT"
    printf '%s\n' "${rules:-no branch at all}" | sed 's/^/    - /'
    confirm "Replace them with \"main only, no reviewers, no wait\"?" || return 1
  else
    confirm "Create the environment \"$FACTORY_ENVIRONMENT\", for runs on main only?" || return 1
  fi

  gh api --method PUT "$path" --input - >/dev/null <<'JSON' || return 1
{
  "wait_timer": 0,
  "reviewers": null,
  "deployment_branch_policy": { "protected_branches": false, "custom_branch_policies": true }
}
JSON
  # A tag can be called main as well, so the type counts.
  for id in $(gh api --paginate "$path/deployment-branch-policies" --jq '.branch_policies[] | select(.type != "branch" or .name != "main") | .id'); do
    gh api --method DELETE "$path/deployment-branch-policies/$id" >/dev/null || return 1
  done
  rules=$(environment_rules "$repo") || return 1
  if ! grep -Fxq "$wanted" <<<"$rules"; then
    gh api --method POST "$path/deployment-branch-policies" -f name=main -f type=branch >/dev/null || return 1
    rules=$(environment_rules "$repo") || return 1
  fi
  if [[ "$rules" != "$wanted" ]]; then
    printf '  GitHub still reports other rules:\n'
    printf '%s\n' "$rules" | sed 's/^/    - /'
    return 1
  fi
  printf '  It accepts runs on main only now. See Settings → Environments.\n'
}

# environment_secret_date REPO NAME prints when a secret was last stored in the
# environment, and nothing if it isn't there.
environment_secret_date() {
  gh secret list --repo "$1" --env "$FACTORY_ENVIRONMENT" --json name,updatedAt --jq ".[] | select(.name == \"$2\") | .updatedAt"
}

# has_repository_secret REPO NAME
has_repository_secret() {
  gh secret list --repo "$1" --json name --jq '.[].name' | grep -Fx "$2" >/dev/null
}

# store_environment_secret REPO NAME VALUE stores it and checks by name that it
# is there: with an old copy in the repository, a miss would go unnoticed.
store_environment_secret() {
  printf '%s' "$3" | gh secret set "$2" --repo "$1" --env "$FACTORY_ENVIRONMENT" >/dev/null || return 1
  [[ -n "$(environment_secret_date "$1" "$2")" ]]
}
