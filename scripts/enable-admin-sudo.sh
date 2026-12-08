#!/bin/bash
set -euo pipefail

# Run once from the Mac terminal: sudo /bin/bash scripts/enable-admin-sudo.sh
if [[ "$(/usr/bin/uname -s)" != Darwin ]]; then
  echo 'Script này chỉ hỗ trợ macOS.' >&2
  exit 1
fi
admin_user=${SUDO_USER:-}
if [[ $EUID -ne 0 || -z "$admin_user" || "$admin_user" == root ]]; then
  echo 'Chạy bằng sudo từ tài khoản quản trị đang chạy Agent Harbor.' >&2
  exit 1
fi
if [[ ! "$admin_user" =~ ^[a-zA-Z_][a-zA-Z0-9_-]*$ ]] || ! /usr/bin/id -Gn "$admin_user" | /usr/bin/grep -qw admin; then
  echo 'Chỉ cấp quyền cho tài khoản quản trị macOS.' >&2
  exit 1
fi
if ! /usr/bin/grep -Eq '^[#@]includedir[[:space:]]+(/private)?/etc/sudoers\.d/?[[:space:]]*$' /private/etc/sudoers; then
  echo 'sudoers chưa nạp /etc/sudoers.d. Cần kiểm tra bằng sudo visudo.' >&2
  exit 1
fi

rule="/private/etc/sudoers.d/agent-harbor-${admin_user}"
scratch=$(/usr/bin/mktemp -d /private/tmp/agent-harbor-sudo.XXXXXX)
trap '/bin/rm -rf "$scratch"' EXIT
/usr/bin/printf '%s ALL=(ALL) NOPASSWD: ALL\n' "$admin_user" > "$scratch/rule"
/usr/sbin/visudo -cf "$scratch/rule"
/usr/sbin/visudo -c
if [[ -e "$rule" || -L "$rule" ]]; then
  echo "Đã có $rule. Không ghi đè; kiểm tra bằng sudo visudo -f $rule." >&2
  exit 1
fi
/usr/bin/install -o root -g wheel -m 0440 "$scratch/rule" "$rule"
if ! /usr/sbin/visudo -c; then
  /bin/rm -f "$rule"
  echo 'Cấu hình không hợp lệ; đã gỡ rule vừa tạo.' >&2
  exit 1
fi
echo "Đã cấp sudo không mật khẩu cho $admin_user."
echo 'Quyền áp dụng cho mọi tiến trình của tài khoản này, kể cả terminal và agent.'
echo 'Kiểm tra trong terminal Agent Harbor: sudo -n /usr/bin/id -u (phải trả về 0).'
echo "Thu hồi: sudo /bin/rm $rule"
