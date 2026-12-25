const $ = (x) => document.querySelector(x);
let catalog = [];
async function api(path, options = {}) {
  const r = await fetch('/api/employee-admin' + path, {
    ...options,
    headers: { 'Content-Type': 'application/json' },
    cache: 'no-store',
  });
  if (r.status === 401) throw new Error('Vui lòng đăng nhập Admin tại trang chính.');
  const j = await r.json();
  if (!r.ok) throw new Error(j.error || 'Không thực hiện được thao tác.');
  return j;
}
function elem(tag, text) {
  const e = document.createElement(tag);
  if (text !== undefined) e.textContent = text;
  return e;
}
function field(label, control) {
  const l = elem('label', label);
  l.append(control);
  return l;
}
function grant() {
  const row = elem('div');
  row.className = 'grant';
  const select = elem('select');
  for (const team of catalog) {
    const o = elem('option', team.name);
    o.value = team.id;
    select.append(o);
  }
  const cwd = elem('input');
  cwd.required = true;
  cwd.placeholder = 'Thư mục tuyệt đối được phép thực thi';
  const check = elem('input');
  check.type = 'checkbox';
  const l = field('Cho phép tạo task và gửi yêu cầu', check);
  l.className = 'check';
  const roles = elem('div');
  const remove = elem('button', 'Bỏ Team');
  remove.type = 'button';
  remove.onclick = () => row.remove();
  const render = () => {
    const team = catalog.find(t => t.id === select.value);
    cwd.readOnly = Boolean(team?.defaultCwd);
    cwd.value = team?.defaultCwd || '';
    roles.replaceChildren();
    for (const member of catalog.find((t) => t.id === select.value)?.members || []) {
      const ta = elem('textarea');
      ta.maxLength = 4000;
      ta.rows = 2;
      ta.dataset.member = member.id;
      ta.placeholder = 'Nội dung vai trò đã duyệt (không chứa bí mật)';
      roles.append(field('Vai trò MD · ' + member.name, ta));
    }
  };
  select.onchange = render;
  row.append(field('Team', select), field('Thư mục làm việc (theo Team)', cwd), l, roles, remove);
  row.getGrant = () => ({
    teamId: select.value,
    cwd: cwd.value,
    allowExecution: check.checked,
    roles: Object.fromEntries(
      [...roles.querySelectorAll('textarea')]
        .filter((t) => t.value.trim())
        .map((t) => [t.dataset.member, t.value]),
    ),
  });
  $('#grants').append(row);
  render();
}
async function refresh() {
  const data = await api('/accounts');
  catalog = data.teams;
  $('#accounts').replaceChildren();
  for (const user of data.users) {
    const row = elem('div');
    row.className = 'account';
    row.append(elem('strong', user.username + ' · ' + (user.enabled ? 'Đang hoạt động' : 'Đã thu hồi')));
    for (const g of user.assignment) {
      row.append(
        elem(
          'p',
          (catalog.find((t) => t.id === g.teamId)?.name || 'Team đã xóa') +
            ' · ' +
            (g.allowExecution ? 'Thực thi' : 'Chỉ xem'),
        ),
      );
    }
    if (user.enabled) {
      const b = elem('button', 'Thu hồi tài khoản');
      b.className = 'danger';
      b.onclick = async () => {
        if (!confirm('Thu hồi quyền đăng nhập của ' + user.username + '?')) return;
        try {
          await api('/accounts/' + encodeURIComponent(user.id), { method: 'DELETE' });
          await refresh();
        } catch (e) {
          $('#notice').textContent = e.message;
        }
      };
      row.append(b);
    }
    $('#accounts').append(row);
  }
  if (!data.users.length) $('#accounts').textContent = 'Chưa có tài khoản nhân viên.';
  if (!catalog.length) {
    $('#add').disabled = true;
    $('#notice').textContent = 'Tạo Team trước khi cấp tài khoản.';
  } else if (!$('#grants').children.length) grant();
}
$('#add').onclick = grant;
$('#create').onsubmit = async (e) => {
  e.preventDefault();
  const form = e.currentTarget,
    b = form.querySelector('.primary');
  b.disabled = true;
  $('#notice').textContent = '';
  try {
    await api('/accounts', {
      method: 'POST',
      body: JSON.stringify({
        ...Object.fromEntries(new FormData(form)),
        assignment: [...$('#grants').children].map((g) => g.getGrant()),
      }),
    });
    form.reset();
    $('#grants').replaceChildren();
    await refresh();
    $('#notice').textContent = 'Đã tạo tài khoản.';
  } catch (e) {
    $('#notice').textContent = e.message;
  } finally {
    b.disabled = false;
  }
};
refresh().catch((e) => {
  $('#accounts').textContent = e.message;
  $('#create')
    .querySelectorAll('button,input')
    .forEach((e) => (e.disabled = true));
});
