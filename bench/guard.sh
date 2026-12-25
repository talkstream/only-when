#!/bin/bash
# The bash half of the synthetic guards: jq reads the command, grep looks for the trigger. $1 is an extended regular expression.
cmd=$(jq -r '.tool_input.command // empty')
printf '%s' "$cmd" | grep -Eq -- "$1" || exit 0
case "$cmd" in
  *DENYME*) printf '%s\n' '{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"deny","permissionDecisionReason":"bench guard"}}' ;;
esac
