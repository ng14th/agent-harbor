// These are ordinary form values, not code editors, passwords, or command composers.
// Preserve the real 16px font for iOS focus while reducing the visual size.
let mobileQuery;
function moveField(field, move) {
  const focused = field.ownerDocument?.activeElement === field;
  let selection;
  if (focused && typeof field.selectionStart === 'number') selection = [field.selectionStart, field.selectionEnd, field.selectionDirection];
  move();
  if (focused && field.ownerDocument?.activeElement !== field) {
    field.focus({ preventScroll: true });
    if (selection) field.setSelectionRange(...selection);
  }
}
export function compactMobileDialogFields(form) {
  if (!mobileQuery) {
    mobileQuery = window.matchMedia('(max-width:720px)');
    mobileQuery.addEventListener('change', () => {
      const openForm = document.querySelector('#modal[open] #dialog-form');
      if (openForm) compactMobileDialogFields(openForm);
    });
  }
  if (!mobileQuery.matches) {
    for (const shell of form.querySelectorAll('.mobile-compact-field')) moveField(shell.firstElementChild || shell.childNodes[0], () => shell.replaceWith(...shell.childNodes));
    return;
  }
  const selector = [
    '.terminal-create-details input[name="name"]', '.terminal-edit-details input[name="name"]',
    '.terminal-create-details input[name="cwd"]', '.terminal-edit-details input[name="cwd"]',
    '.session-config-team input[name="name"]', '.session-config-team input[data-session-member-timeout]',
    '.account-create-info input[name="name"]', '.agent-info-details input[name="name"]',
    '.team-create-fields input[name="name"]', '#dialog-form:has(#ssh-proxy-type) input[name="name"]',
    'input[name="host"]', 'input[name="username"]', 'input[name="port"]', 'input[name="proxyHost"]',
    'input[name="proxyPort"]', 'input[name="proxyUsername"]', 'input[name="identityFile"]',
    'input[name="proxyIdentityFile"]', 'input[name="appPath"]',
    '#model-catalog-path',
  ].join(',');
  for (const field of form.querySelectorAll(selector)) {
    if (field.readOnly || field.type === 'password' || field.closest('.mobile-compact-field,.compact-resource-field')) continue;
    const wrapper = form.ownerDocument.createElement('span');
    wrapper.className = 'mobile-compact-field';
    moveField(field, () => { field.before(wrapper); wrapper.append(field); });
  }
}
