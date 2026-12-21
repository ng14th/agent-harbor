if [[ -n ${_harbor_shell_user_zdotdir:-} ]]; then
  export ZDOTDIR=$_harbor_shell_user_zdotdir
else
  unset ZDOTDIR
fi
if [[ -r ${ZDOTDIR:-$HOME}/.zprofile ]]; then builtin source "${ZDOTDIR:-$HOME}/.zprofile"; fi
if [[ -o rcs ]]; then
  _harbor_shell_user_zdotdir=${ZDOTDIR-}
  export ZDOTDIR=$_harbor_shell_init_dir
else
  unset _harbor_shell_init_dir _harbor_shell_user_zdotdir HARBOR_SHELL_PROMPT
fi
