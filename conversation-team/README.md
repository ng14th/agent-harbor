# Cấu hình hội thoại nhóm

Bốn mẫu JSON được nạp từ thư mục này vào luồng chạy có sổ nhiệm vụ. Mỗi mẫu có cùng cấu trúc cho tiếng Việt và tiếng Anh.

| Phạm vi | Tiếng Việt | Tiếng Anh | Khi sử dụng |
| --- | --- | --- | --- |
| Yêu cầu đầu của trưởng nhóm | [leader-first-request.json](leader-first-request.json) | [leader-first-request.en.json](leader-first-request.en.json) | Khởi tạo hoặc cập nhật ngữ cảnh gốc của trưởng nhóm |
| Giao tiếp giữa tác nhân | [agent-to-agent.json](agent-to-agent.json) | [agent-to-agent.en.json](agent-to-agent.en.json) | Giao việc và định tuyến báo cáo, tham vấn, đề nghị thao tác quản trị |
| Thành viên | [worker.json](worker.json) | [worker.en.json](worker.en.json) | Nhiệm vụ, tiêu chí nghiệm thu, quyền thực tế và khuôn phản hồi của thành viên |
| Harbor | [harbor.json](harbor.json) | [harbor.en.json](harbor.en.json) | Điều phối lượt, sửa quyết định không hợp lệ, hết lượt, cập nhật người dùng, lập kiểm tra, phê duyệt và đánh giá báo cáo |

Ngôn ngữ chỉ dẫn lấy từ lựa chọn giao diện khi tạo phiên và được lưu trong `promptLanguage`. Tiếp tục và khôi phục phiên giữ ngôn ngữ đã lưu. Nội dung Markdown, yêu cầu, bằng chứng và chẩn đoán thực tế được giữ nguyên; ứng dụng không tự dịch dữ liệu người dùng hoặc đầu ra công cụ.

## Ghép dữ liệu thực tế

`server/modules/teams/leader-first-request.js` ghép yêu cầu đầu của trưởng nhóm. `server/modules/teams/team-json.js` ghép thông điệp, yêu cầu thành viên và sự kiện Harbor. Các mẫu không chứa mã tài khoản, đường dẫn riêng hoặc thông tin xác thực cố định. Giá trị động được viết dưới dạng placeholder nguyên giá trị JSON, ví dụ `"content": "{{userTask}}"`, `"enabled": "{{enabled}}"`. Object/mảng phức tạp có mô tả kiểu và các trường rõ ràng, ví dụ:

```json
{
  "$template": "value",
  "type": "array",
  "instruction": "Danh sách message, chỉ dữ liệu định tuyến",
  "items": {
    "sessionId": "{{sessionId}}",
    "requestId": "{{requestId}}",
    "payload": { "text": { "sharedMessageIndex": "{{messageIndex}}" } }
  },
  "itemType": "object",
  "value": "{{messages}}"
}
```

Chỉ `value` được thay thế; `instruction`, `items`/`object`, `optionalFields`, `variants` là mô tả **chỉ ở file mẫu**, không gửi tới AI. Renderer kiểm tra kiểu object/array và kiểu phần tử nếu khai báo, giữ nguyên mọi trường thực tế kể cả biến thể/không bắt buộc; không thay bằng ví dụ hoặc bỏ trường chưa liệt kê. Mô tả không thay thế schema kiểm tra phản hồi hoặc quyền của runtime.

Renderer thay thế theo kiểu dữ liệu thật (chuỗi, mảng, đối tượng, số, boolean, null), không ghép chuỗi JSON, không diễn giải lại nội dung Markdown/yêu cầu đã cung cấp. Placeholder thiếu hoặc không hợp lệ làm dừng lượt gửi thay vì chuyển nguyên mẫu tới agent. Các mảng rỗng hoặc giá trị cố định thật sự vẫn giữ nguyên.

- `rules.content` chứa nguyên văn Markdown từ cấu hình bắt đầu phiên. Chỉ Leader nhận Markdown điều phối chung; Worker không có block rules, làm theo Agent.md/skill riêng, nhiệm vụ được giao và quyền thực tế. Không đọc lại nội dung kỹ năng, quy tắc hoặc tệp vai trò để chèn vào prompt.
- `team.leader` có `currentAgentId` và `leaderID`. `team.member` chỉ có `id`, `name`, `agent_path`; đường dẫn trỏ tới tệp vai trò `agent.md` để trưởng nhóm tự đọc khi phân công.
- `currentTurn.checkpoint` chứa trạng thái nhiệm vụ. `mode=replace` thay toàn bộ danh sách; `mode=update` chỉ cập nhật các nhiệm vụ được gửi. Harbor kiểm tra trạng thái và quyền trong code trước khi áp dụng quyết định.
- `assignment` của thành viên dùng mẫu giao tiếp giữa tác nhân, gồm định danh phiên, yêu cầu, nhiệm vụ, bên gửi, bên nhận, loại và nội dung. Danh sách `messages` có descriptor array với `value: "{{messages}}"` chỉ chứa dữ liệu định tuyến và tham chiếu chỉ số; hướng dẫn định tuyến/tin cậy xuất hiện đúng một lần ở bootstrap, không lặp trong từng assignment/message hoặc lượt sau.
- `subagents` chứa trạng thái bật, số lượng tối đa, loại mô hình và mức suy luận. Các cuộc kiểm tra phụ trợ dùng sự kiện Harbor bằng JSON, chạy chỉ đọc và không nhận quyền sudo của trưởng nhóm.

Sau lượt được xác nhận thành công, ứng dụng giữ ngữ cảnh trong cuộc hội thoại gốc và chỉ gửi phần thay đổi; không lặp lại quy tắc, danh sách thành viên hoặc schema khi không đổi. Lượt gửi lỗi không xác nhận các dấu trạng thái nên lần thử tiếp theo vẫn gửi đủ dữ liệu chưa nhận.

## Lịch sử và phản hồi

Không thêm `sharedConversation` vào yêu cầu đầu của trưởng nhóm nếu lịch sử chỉ gồm yêu cầu hiện tại. Khi cần lịch sử, dùng snapshot bất biến và phạm vi dòng; không nhét toàn bộ hội thoại vào prompt. Đính kèm giữ mã tham chiếu để nhà cung cấp trích ảnh hoặc tệp theo luồng hiện có. Với kiểm tra phụ trợ, snapshot nằm trong phạm vi đọc của chính cuộc kiểm tra đó.

[leader-response.schema.json](leader-response.schema.json) là định nghĩa duy nhất của phản hồi trưởng nhóm; bộ thực thi dùng chung và kiểm tra quyết định. [worker-response.schema.json](worker-response.schema.json) phân biệt `report`, `failed`, `consult_leader`, `request_privileged`. [provider-response.json](provider-response.json) cấu hình cách ghép descriptor response với `value: "{{response}}"`: `send` cho Leader Codex/Claude CLI truyền schema đầy đủ qua transport (outputSchema hoặc --json-schema), bỏ hẳn trường response trong prompt. `replace` cho Antigravity ACP hoặc HTTPS API thay placeholder bằng chỉ dẫn và shape ngắn tạo từ schema gốc. Chỉ transport CLI có schema mới được dùng send; cấu hình không hợp lệ làm dừng trước khi gửi. Runtime vẫn kiểm tra schema và trạng thái. Worker luôn là lượt native không cấu trúc, dùng descriptor response với `value: "{{response}}"` với shape ngắn theo từng action, được sinh từ schema Worker gốc (common taskId, report/failed, consult_leader, request_privileged). Không đổi chế độ tool/permission của Worker.

Báo cáo JSON sai mã nhiệm vụ hoặc thiếu dữ liệu không được xem là hoàn thành. `failed` giữ bằng chứng và giới hạn trong lỗi thực tế; không tạo báo cáo hoàn thành để nghiệm thu. Phản hồi văn bản từ cuộc hội thoại gốc của phiên cũ vẫn được đọc tương thích; nội dung mới gửi tới tác nhân trong phiên có sổ nhiệm vụ dùng JSON. Các phiên cũ chưa có sổ nhiệm vụ giữ giao thức cũ.

API của trưởng nhóm được đọc đúng các tệp vai trò liệt kê tại `team.member[].agent_path`, không được sửa chúng hoặc nhờ đó đọc cả thư mục tài khoản. Quyền từ chối, thử lại, tiêu chí nghiệm thu và giới hạn lượt vẫn được kiểm tra trong bộ thực thi.

Worker nhận một nhiệm vụ hiện tại duy nhất trong `assignment.payload` (nội dung, tiêu chí nghiệm thu, phạm vi/phụ thuộc, trạng thái/lần thử, bằng chứng lần thử liên quan và ràng buộc từ chối). Worker checkpoint chỉ giữ metadata requestId/rounds/limit, không lặp tasks/acceptance của toàn nhóm; Leader vẫn nhận ledger đầy đủ. Lịch sử chia sẻ giữ nguyên để đối chiếu bằng chứng theo chỉ số.

Các bảng trong [review/](review/) mô tả các mẫu đã áp dụng để đối chiếu khi thử nghiệm thực tế.
