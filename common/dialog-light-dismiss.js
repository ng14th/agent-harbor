// Native light dismiss where supported, with a backdrop-only fallback for
// older Safari. Dialog padding and keyboard-generated clicks must not dismiss.
export function enableDialogLightDismiss(dialog) {
  dialog.setAttribute('closedby', 'any');
  if ('closedBy' in dialog) return;
  dialog.addEventListener('click', event => {
    if (event.target !== dialog || event.detail === 0) return;
    const { left, right, top, bottom } = dialog.getBoundingClientRect();
    if (event.clientX < left || event.clientX > right || event.clientY < top || event.clientY > bottom) dialog.close();
  });
}
