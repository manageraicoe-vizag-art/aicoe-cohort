#!/usr/bin/env bash
# Puts the two sign-in emails (magic_link.html and confirmation.html, with their subjects) on the live project,
# and nothing else. Run it after changing either file:   bash supabase/templates/push.sh <project-ref>
#
# Don't run `supabase config push` from the repo instead: config.toml also holds the local-development site
# address and redirect URLs, and that would put them on the live project. This pushes from a temporary folder
# whose config names only the two emails; settings a config doesn't name are left as they are.
set -euo pipefail
ref="${1:?usage: bash supabase/templates/push.sh <project-ref>}"
here="$(cd "$(dirname "$0")" && pwd)"
tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT
mkdir -p "$tmp/supabase/templates"
cp "$here"/*.html "$tmp/supabase/templates/"
# only the [auth.email.template.*] tables of config.toml
awk '/^\[/ { on = /^\[auth\.email\.template\./ } on' "$here/../config.toml" > "$tmp/supabase/config.toml"
grep -q content_path "$tmp/supabase/config.toml" || { echo "No sign-in email templates found in config.toml" >&2; exit 1; }
supabase config push --workdir "$tmp" --project-ref "$ref"
