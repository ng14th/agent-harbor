# Entry point for macOS Shell panes only. Restore the user's startup directory
# while sourcing each original file, then let zsh find the next Harbor shim.
typeset -g _harbor_shell_init_dir=$ZDOTDIR
if [[ -n ${HARBOR_SHELL_ORIGINAL_ZDOTDIR:-} ]]; then
  export ZDOTDIR=$HARBOR_SHELL_ORIGINAL_ZDOTDIR
else
  unset ZDOTDIR
fi
unset HARBOR_SHELL_ORIGINAL_ZDOTDIR
if [[ -r ${ZDOTDIR:-$HOME}/.zshenv ]]; then builtin source "${ZDOTDIR:-$HOME}/.zshenv"; fi
if [[ -o rcs ]]; then
  typeset -g _harbor_shell_user_zdotdir=${ZDOTDIR-}
  export ZDOTDIR=$_harbor_shell_init_dir
else
  unset _harbor_shell_init_dir HARBOR_SHELL_PROMPT
fi
