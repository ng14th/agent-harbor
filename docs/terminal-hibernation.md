# Ngủ đông Terminal Agent và Shell

Chỉ các terminal có `kind=agent` được quản lý theo thời gian nhàn rỗi.
Team Agent và các phiên đăng nhập, đăng xuất, kiểm tra, cài đặt giữ nguyên.

| Thời gian không hoạt động | Xử lý |
| --- | --- |
| 15 phút | Lưu màn hình/lịch sử, đóng tmux và tiến trình của phiên, chuyển sang **Ngủ đông** |
| 24 giờ | Xóa phiên và dữ liệu tạm theo luồng **Stop session**, kể cả phiên đang ngủ đông |

Server kiểm tra mỗi 30 giây. Mốc 24 giờ tính từ hoạt động cuối, không tính lại
từ lúc ngủ đông. Thao tác nhập được chấp nhận, output của pane tmux và trạng thái
agent đang làm việc cập nhật thời gian hoạt động. Đóng trình duyệt không ngăn
việc theo dõi output. Poll HTTP, heartbeat và resize không được tính là nhập liệu.

Shell chỉ được coi là nhàn rỗi khi còn ở shell và không có tiến trình con,
kể cả tác vụ nền hoặc lệnh `sleep` không phát output. Với agent CLI, server cần
trạng thái hoàn tất từ hook của nhà cung cấp và ID hội thoại cụ thể. Trạng thái
đang làm việc, chờ tương tác hoặc không xác định được giữ chạy. Server kiểm tra
lại trước khi đóng để bảo vệ tác vụ vừa bắt đầu.

## Mở lại

Chọn phiên ngủ đông để đọc lịch sử đã lưu; bấm **Tiếp tục phiên** để mở lại.
Việc xem phiên, kết nối lại hoặc tải lại trang không tự đánh thức tiến trình.

- Shell khôi phục thư mục hiện tại, mất biến và trạng thái trong RAM.
- Codex, Claude và Gemini dùng ID hội thoại do hook trả về, không chọn hội thoại
  gần nhất trong hồ sơ dùng chung.
- Agent API trực tiếp dùng lại ID và lịch sử JSON, không gửi lại prompt đã xong.
- Mã phiên, thời điểm tạo, review workspace và phạm vi ảnh/tệp đính kèm được giữ
  trong thời gian ngủ đông. Stop session hoặc hết 24 giờ xóa phiên và tệp tạm;
  lịch sử do CLI lưu trong hồ sơ nhà cung cấp vẫn theo hành vi Stop cũ.

## Điều kiện và giới hạn

Các CLI đã chạy trước bản cập nhật không có hook theo dõi; nếu không xác định
được trạng thái, server giữ chúng chạy. Tạo terminal mới để có hook. Codex cần
ít nhất một thông báo hoàn tất lượt để xác định ID và trạng thái nhàn rỗi.
Hook bị tắt hoặc CLI không báo hoàn tất cũng giữ phiên chạy.

Cấu hình hook chỉ được truyền cho Terminal Agent; không sửa hồ sơ gốc và không
thêm hook vào Team. Hook chỉ lưu ID, trạng thái và thời điểm, không lưu prompt.
Claude nhận settings riêng; Gemini giữ nội dung system settings/defaults và thêm
hook trong bản sao riêng; Codex chuyển tiếp notify đã cấu hình trong hồ sơ.
Các daemon dùng chung hoặc tiến trình ngoài phiên không bị chủ động đóng.

Trạng thái ngủ đông và thời gian hoạt động được lưu trong SQLite; lịch sử màn
hình và checkpoint ở thư mục riêng `terminal-lifecycle/<session-id>` có quyền
truy cập giới hạn. Khởi động lại server không tự đánh thức phiên.

## API

- `GET /api/sessions/:id/history`: đọc màn hình lưu, yêu cầu đăng nhập.
- `POST /api/sessions/:id/resume`: mở lại phiên `kind=agent` đang ngủ đông;
  giữ giới hạn 32 phiên chạy, khóa tài khoản và kiểm tra hồ sơ hiện hành.
- Overview có `status=hibernated`, `canResume` và `lastActiveAt` cho terminal thường.
- WebSocket thông báo `{type:"lifecycle",action:"hibernate"|"remove"}` trước
  khi ngắt viewer; client không tự resume.

Kiểm thử dùng tmux thật và đồng hồ điều khiển để đi qua mốc 15 phút/24 giờ,
kiểm tra PID đã thoát, khôi phục cwd, công việc im lặng, output không có viewer,
ID hội thoại, lịch sử API, ảnh/tệp, xác thực và việc loại trừ Team.
