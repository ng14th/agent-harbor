# Ngủ đông Terminal Agent và Shell

Chỉ các terminal có `kind=agent` được quản lý theo thời gian nhàn rỗi.
Các phiên đăng nhập, đăng xuất, kiểm tra, cài đặt giữ nguyên. Team dùng vòng đời riêng bên dưới.

| Thời gian không hoạt động | Xử lý |
| --- | --- |
| 15 phút | Lưu màn hình/lịch sử, đóng tmux và tiến trình của phiên, chuyển sang **Ngủ đông** |
| 24 giờ | Xóa phiên và dữ liệu tạm theo luồng **Stop session**, kể cả phiên đang ngủ đông |

Server kiểm tra mỗi 30 giây. Mốc 24 giờ tính từ hoạt động cuối, không tính lại
từ lúc ngủ đông. Thao tác nhập được chấp nhận, output của pane tmux và trạng thái
agent đang làm việc cập nhật thời gian hoạt động. Với agent, server so sánh nội dung màn hình và trạng thái công việc: cập nhật quota/status định kỳ hoặc vẽ lại cùng nội dung không đặt lại mốc nhàn rỗi. Đóng trình duyệt không ngăn
việc theo dõi output. Poll HTTP, heartbeat và resize không được tính là nhập liệu.

Shell chỉ được coi là nhàn rỗi khi còn ở shell và không có tiến trình con,
kể cả tác vụ nền hoặc lệnh `sleep` không phát output. Với agent CLI, server cần
trạng thái hoàn tất từ hook của nhà cung cấp và ID hội thoại cụ thể. Trạng thái
đang làm việc, chờ tương tác hoặc không xác định được giữ chạy. Server kiểm tra
lại trước khi đóng để bảo vệ tác vụ vừa bắt đầu.

## Ngủ đông chủ động

Bấm **Ngủ đông** ở đầu phiên terminal trên web/mobile để giải phóng RAM trước mốc 15 phút. Phiên phải nhàn rỗi và agent phải có ID hội thoại hợp lệ để khôi phục. Nếu đang xử lý hoặc còn yêu cầu sẵn sàng chạy, hãy hoàn tất hoặc tạm dừng yêu cầu trước. Phiên Team và terminal đăng nhập/cài đặt dùng vòng đời riêng nên không có nút này.

Thao tác lưu lịch sử, đóng tiến trình và thông báo tới các trình duyệt đang xem. Mã phiên và đính kèm được giữ; quyền sudo theo phiên bị thu hồi như khi tự ngủ đông. Thời hạn lưu 24 giờ được tính lại từ thao tác ngủ đông chủ động.

## Mở lại

Chọn phiên ngủ đông để đọc lịch sử đã lưu; bấm **Tiếp tục phiên** để mở lại.
Việc xem phiên, kết nối lại hoặc tải lại trang không tự đánh thức tiến trình.

- Shell khôi phục thư mục hiện tại, mất biến và trạng thái trong RAM.
- Codex và Claude dùng ID hội thoại do hook trả về, không chọn hội thoại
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
Claude nhận settings riêng và Codex chuyển tiếp notify đã cấu hình trong hồ sơ.
Terminal Antigravity CLI dùng status line theo phiên để xác nhận nhàn rỗi; thiếu trạng thái hoặc ID hội thoại thì tiếp tục chạy.
Các daemon dùng chung hoặc tiến trình ngoài phiên không bị chủ động đóng.

Trạng thái ngủ đông và thời gian hoạt động được lưu trong SQLite; lịch sử màn
hình và checkpoint ở thư mục riêng `terminal-lifecycle/<session-id>` có quyền
truy cập giới hạn. Khởi động lại server không tự đánh thức phiên.

## API

- `GET /api/sessions/:id/history`: đọc màn hình lưu, yêu cầu đăng nhập.
- `POST /api/sessions/:id/hibernate`: ngủ đông chủ động, yêu cầu đăng nhập và Origin hợp lệ; trả 409 khi phiên chưa nhàn rỗi/không có checkpoint hoặc còn yêu cầu đang xử lý.
- `POST /api/sessions/:id/resume`: mở lại phiên `kind=agent` đang ngủ đông;
  giữ giới hạn 32 phiên chạy, khóa tài khoản và kiểm tra hồ sơ hiện hành.
- Overview có `status=hibernated`, `canResume` và `lastActiveAt` cho terminal thường.
- WebSocket thông báo `{type:"lifecycle",action:"hibernate"|"remove"}` trước
  khi ngắt viewer; client không tự resume.

Kiểm thử dùng tmux thật và đồng hồ điều khiển để đi qua mốc 15 phút/24 giờ,
kiểm tra PID đã thoát, khôi phục cwd, công việc im lặng, output không có viewer,
ID hội thoại, lịch sử API, ảnh/tệp, xác thực và việc loại trừ Team.

## Phiên Team

- Mỗi phiên có một mục trong danh sách web/mobile, dùng tên phiên hiện tại.
- **Tạm dừng phiên** dừng runtime và các agent của phiên, giữ cấu hình, lịch sử,
  hàng đợi và ảnh/tệp để **Tiếp tục phiên**. Không xóa phiên hoặc chạy lại câu hỏi đầu.
- Xử lý xong chuyển về **Chờ lệnh**; sau 1 giờ không hoạt động, phiên chuyển
  thẳng sang **Tạm dừng**, đóng runtime nhưng giữ lịch sử. Team không còn bước
  ngủ đông riêng; phiên ngủ đông cũ cũng hiển thị là **Tạm dừng**.
  Server kiểm tra mỗi 30 giây; đang xử lý, có yêu cầu chờ chạy hoặc trạng thái
  tiến trình không xác định thì không tự tạm dừng.
- Hoạt động thay đổi cấu hình/hàng đợi, nhập liệu và cập nhật của runner tính lại
  thời gian nhàn rỗi; xem lịch sử và poll không tính. Team không bị xóa sau 24 giờ.
- `POST /api/team-runs/:id/stop` dừng tạm; `POST /api/team-runs/:id/resume`
  mở runtime với cùng lịch sử và mã phiên. Phiên mở lại ở trạng thái chờ yêu cầu mới. Hàng đợi cũ được giữ và chỉ chạy
  khi bạn gửi lệnh mới hoặc chọn tiếp tục/Steer ở ô soạn tin. Quyền sudo cần cấp lại sau khi đóng runtime.

Nút **Xóa phiên** chỉ nằm trong danh sách phiên team trên web/mobile. Sau xác nhận,
`DELETE /api/team-runs/:id` dừng agent, xóa thư mục riêng của phiên (cấu hình,
lịch sử, bộ nhớ API và mã hội thoại), hàng đợi, metadata review và đính kèm do app
quản lý. Không thể resume lại phiên đã xóa; hồ sơ agent và file project được giữ.
