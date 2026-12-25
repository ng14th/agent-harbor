if [[ -n ${_harbor_shell_user_zdotdir:-} ]]; then
  export ZDOTDIR=$_harbor_shell_user_zdotdir
else
  unset ZDOTDIR
fi
# /etc/zshrc sets the history path before this shim runs. Keep the real
# history location so it isn't created in the Agent Harbor installation.
if [[ $HISTFILE == "$_harbor_shell_init_dir/.zsh_history" ]]; then
  HISTFILE=${ZDOTDIR:-$HOME}/.zsh_history
fi
if [[ -r ${ZDOTDIR:-$HOME}/.zshrc ]]; then builtin source "${ZDOTDIR:-$HOME}/.zshrc"; fi
# Do not replace a user/theme prompt. The remaining .zlogin and .zlogout
# files are discovered normally because the user's ZDOTDIR is restored.
if [[ $PROMPT == '%n@%m %1~ %# ' && -n ${HARBOR_SHELL_PROMPT:-} ]]; then
  PROMPT=$HARBOR_SHELL_PROMPT
fi
# A managed terminal's sudo bridge must precede system sudo even when
# path_helper or the user's login files reorder PATH. Never change user files.
if [[ ${HARBOR_MANAGED_SUDO:-} == 1 && -n ${HARBOR_SUDO_WRAPPER:-} && ${path[1]:-} != ${HARBOR_SUDO_WRAPPER:h} ]]; then
  path=("${HARBOR_SUDO_WRAPPER:h}" "${path[@]}")
  export PATH
fi
unset _harbor_shell_init_dir _harbor_shell_user_zdotdir HARBOR_SHELL_PROMPT
