import { ui } from '../../app/i18n.js';

export function renderServerAccess(policy, icon, esc) {
  const supported = policy?.supported === true;
  const enabled = policy?.enabled === true;
  const requested = enabled || policy?.requested === true;
  const expired = policy?.needsAuthorization === true;
  const status = expired ? ui('Cần xác thực lại') : enabled ? ui('Đã bật') : ui('Đã tắt');
  return ui`<section class="server-access-card" aria-label="Quyền máy chủ"><label class="server-access-switch"><span><strong>${icon('shield',18)} Full access + sudo</strong><small>${esc(status)}</small></span><input id="server-access-toggle" class="session-switch" role="switch" type="checkbox" ${requested?'checked':''} ${!supported||policy?.updating?'disabled':''}></label><p>Áp dụng cho các phiên Team và Terminal CLI/Shell của quản trị viên trên máy chủ này. Phiên API trực tiếp và tài khoản Nhân viên không được nâng quyền.</p><p>Chỉ nhập mật khẩu một lần ở đây. Sau khi tạm dừng và mở lại phiên, không cần xác thực riêng. Mật khẩu chỉ giữ trong bộ nhớ đến khi tắt quyền hoặc restart dịch vụ.</p>${expired?ui('<button type="button" id="server-access-authorize" class="secondary">Xác thực lại máy chủ</button>'):''}${!supported?ui('<p class="server-access-note">Máy chủ này chưa hỗ trợ sudo được quản lý.</p>'):''}${policy?.pendingCount?ui`<p class="server-access-note">${esc(policy.pendingCount)} phiên cũ cần mở lại để áp dụng đầy đủ.</p>`:''}<p id="server-access-message" role="status" class="server-access-note"></p></section>`;
}

export function bindServerAccess(root, {policy, api, esc, openDialog, toast, refresh, serverId, currentServer}) {
  const toggle = root?.querySelector('#server-access-toggle');
  if (!toggle || !policy?.supported) return;
  const recover = () => { toggle.checked = Boolean(policy.enabled || policy.requested); toggle.disabled = Boolean(policy.updating); };
  function sameServer() { if (currentServer() !== serverId) throw new Error(ui('Máy chủ đã thay đổi. Mở lại cài đặt quyền.')); }
  function authorize() {
    recover();
    openDialog(ui('Full access + sudo'), ui`<p class="dialog-description">Bật quyền quản trị cho các phiên Admin CLI/Shell trên máy chủ đang kết nối. Thao tác được cấp quyền cao sẽ có thể thay đổi hệ thống. Quyền Employee không đổi.</p><label>Mật khẩu sudo của máy chủ đang kết nối<input type="password" name="sudoPassword" autocomplete="off" maxlength="1024" required placeholder="Nhập mật khẩu sudo"></label><p class="directory-help">Chỉ giữ mật khẩu trong bộ nhớ của dịch vụ. Tắt chế độ này hoặc restart sẽ thu hồi quyền.</p>`, ui('Xác thực & bật'), async fields => {
      try {
        sameServer();
        const result=await api('/server-access',{method:'PUT',body:JSON.stringify({enabled:true,sudoPassword:fields.sudoPassword})});
        await refresh();
        toast(ui('Đã bật Full access + sudo cho máy chủ.')+(result.pendingCount?' '+ui('Phiên cũ cần mở lại để áp dụng đầy đủ.'):''));
      } finally {
        delete fields.sudoPassword;
        const password=document.querySelector('#dialog-form [name="sudoPassword"]');
        if(password)password.value='';
      }
    }, {canSubmit:fields=>typeof fields.sudoPassword==='string'&&fields.sudoPassword.length>0&&fields.sudoPassword.length<=1024});
  }
  toggle.onchange=async()=>{
    if(toggle.checked)return authorize();
    toggle.disabled=true;
    try{sameServer();await api('/server-access',{method:'PUT',body:JSON.stringify({enabled:false})});await refresh();toast(ui('Đã thu hồi sudo máy chủ.'));}
    catch(error){recover();toast(error.message);}
  };
  const retry=root.querySelector('#server-access-authorize');
  if(retry)retry.onclick=authorize;
}
