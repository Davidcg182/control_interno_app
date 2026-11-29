#!/usr/bin/env bash
# PreToolUse Bash: denies git commands that can destroy uncommitted local work.
# Commit, push, merge and the rest stay allowed on purpose: history is recoverable, a wiped
# working tree is not (a `git stash` chain once lost a whole day of local work).
# Denies instead of asking: an approval prompt is one keystroke away from the same damage.

set -uo pipefail

payload="$(cat)"
command="$(printf '%s' "$payload" | jq -r '.tool_input.command // empty')"
[ -z "$command" ] && exit 0

# One segment per shell command, so an allowed `stash list` cannot shield a later `stash pop`.
segments="$(printf '%s' "$command" | tr '\n' ';' | sed -E 's/(&&|\|\||[;&|])/\n/g' | tr -s ' \t' ' ')"

# `git` must sit in command position, so `grep "git stash" notes.md` does not trip the guard.
# Global options, including the values of `-C <path>` and `-c <k=v>`, are swallowed.
prefix='^[[:space:](){}`]*(sudo[[:space:]]+)?(env[[:space:]]+[^[:space:]]+=[^[:space:]]+[[:space:]]+)*git([[:space:]]+(-[Cc][[:space:]]+[^[:space:]]+|-[^[:space:]]+))*[[:space:]]+'
end='([[:space:]]|$|[)}])'
args='(.*[[:space:]])?'

deny() {
  jq -n --arg reason "$1" '{
    hookSpecificOutput: {
      hookEventName: "PreToolUse",
      permissionDecision: "deny",
      permissionDecisionReason: ("BLOQUEADO — " + $reason + "\n\nNo lo reintentes, no lo empaquetes en una línea compuesta y no me lo ofrezcas para aprobar. Si de verdad hace falta, escribe el comando en tu respuesta, explica qué destruye y pídeme que lo corra yo en mi terminal. Para ver otra versión de un archivo usa `git show <ref>:<path>`, nunca la materialices en el árbol de trabajo.")
    }
  }'
  exit 0
}

matches() { printf '%s' "$segment" | grep -Eq "${prefix}$1"; }

while IFS= read -r segment; do
  # Read-only stash subcommands (`list`, `show`) are the only ones allowed.
  if matches "stash${end}" && ! matches "stash[[:space:]]+(list|show)${end}"; then
    deny 'git stash — vacía el árbol de trabajo; una cadena que falla a mitad lo deja mutilado y lo que no está en git no se recupera. Solo se permiten `git stash list` y `git stash show`.'
  fi

  if matches "clean${end}" && ! matches "clean[[:space:]]+${args}(-n|--dry-run)${end}"; then
    deny 'git clean — borra archivos no rastreados sin recuperación posible. Solo se permite `git clean -n` (simulación).'
  fi

  matches "reset[[:space:]]+${args}--(hard|merge|keep)${end}" &&
    deny 'git reset --hard/--merge/--keep — descarta cambios del árbol de trabajo.'

  matches "checkout[[:space:]]+${args}(--|\.|-f|--force)${end}" &&
    deny 'git checkout -- <ruta> / checkout . / checkout -f — sobrescribe archivos del árbol de trabajo.'

  matches "switch[[:space:]]+${args}(-f|--force|--discard-changes)${end}" &&
    deny 'git switch --discard-changes / -f — descarta cambios locales al cambiar de rama.'

  # `restore --staged` alone only unstages; anything touching the worktree is denied.
  if matches "restore${end}"; then
    if ! matches "restore[[:space:]]+${args}(--staged|-S)${end}" || matches "restore[[:space:]]+${args}(--worktree|-W)${end}"; then
      deny 'git restore — sobrescribe archivos del árbol de trabajo. Solo se permite `git restore --staged <ruta>` (quitar del stage).'
    fi
  fi
done <<<"$segments"

exit 0
