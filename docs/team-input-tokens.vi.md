# Input token và nhật ký prompt trong phiên team

[English](team-input-tokens.md)

Một câu hỏi của người dùng có thể tạo nhiều lượt gọi model. Tổng input của phiên là tổng input ở các lượt đó; không phải độ dài câu hỏi ban đầu, cũng không phải dung lượng file trên ổ đĩa.

## Các phần đi vào input

| Bước | Trưởng nhóm | Thành viên |
| --- | --- | --- |
| Khởi tạo/khôi phục hội thoại | CLI nạp cấu hình, hướng dẫn system/developer, công cụ và lịch sử riêng theo nhà cung cấp. | Tương tự, nhưng dùng hội thoại và cấu hình riêng của thành viên. |
| Ngữ cảnh Harbor | Tham chiếu thư mục vai trò, tài nguyên dùng chung và skill; danh sách team, quy tắc điều phối/quyền và giao thức nghiệm thu. | Tham chiếu thư mục vai trò và tài nguyên của thành viên; danh sách team và quy tắc báo cáo/tham khảo trưởng nhóm. |
| Lượt công việc | Yêu cầu người dùng, tin nhắn mới, checkpoint và hướng dẫn điều phối vòng hiện tại. | Yêu cầu liên quan, tin nhắn mới, checkpoint, phân công và tiêu chí hoàn thành. |
| Tài nguyên thực sự được đọc | File dự án, skill, tài liệu, kết quả công cụ và ảnh mà CLI/model đưa vào ngữ cảnh. | Các tài nguyên thành viên đưa vào ngữ cảnh khi thực hiện nhiệm vụ. |
| Các lượt gọi model tiếp theo | Lịch sử riêng, output/tool calls trước đó, báo cáo thành viên và kết quả công cụ mới. | Lịch sử riêng, output/tool calls trước đó và kết quả công cụ mới. |

Harbor chỉ gửi lại các phần context/task/policy/checkpoint thay đổi sau khi agent đã xác nhận lượt trước. Tin nhắn dùng con trỏ của đúng native thread. Điều này giảm văn bản Harbor gửi lại; lịch sử vẫn tồn tại trong context do CLI/provider quản lý. Giữ một thread không bảo đảm cache hit.

Bootstrap v4 chỉ gửi thư mục tham chiếu role, thư mục hướng dẫn dùng chung và thư mục skill, không chèn nguyên văn Markdown. Role của phiên được lưu thành bản riêng bất biến trên đĩa; TEAM chứa ID, tên, provider/model và thư mục role của các thành viên khác. Agent khám phá hướng dẫn, skill và rules liên quan khi cần, không bị chỉ định một tên file MD cố định và không đọc toàn bộ thư viện. Sau lần đọc đầu, agent được hướng dẫn giữ đường dẫn đã khám phá và nội dung cần thiết trong context, dùng lại ở lượt sau; chỉ đọc thêm khi cần tài nguyên mới, tài nguyên/tham chiếu đổi rõ ràng hoặc nội dung không còn sau compact. Agent API được phép đọc role và tài nguyên hướng dẫn đã chia sẻ; file thông tin đăng nhập, cấu hình riêng và quyền ghi ngoài workspace vẫn bị chặn.

Harbor chỉ gửi bootstrap lại khi phiên agent chưa xác nhận hoặc tham chiếu/cấu hình thay đổi. Khi nâng cấp từ v2/v3, bootstrap được thay thế một lần; các mốc task/policy/checkpoint tương thích vẫn được dùng lại. Native thread và lịch sử giữ nguyên. Markdown đã được đưa vào lịch sử CLI hay log audit cũ không bị xóa. Dùng lại context không bảo đảm provider cache hit, không bảo đảm CLI sẽ không tự đọc tài nguyên, và không đồng nghĩa input tính phí bằng 0.

Khởi chạy CLI, đọc cấu hình model/effort hay liệt kê file trên ổ đĩa không tự động tương đương với việc đưa toàn bộ nội dung vào model. Tài nguyên chỉ đóng góp input khi nội dung/metadata của nó được đưa vào context. Skill có thể xuất hiện qua danh mục hoặc hướng dẫn ngắn trước, rồi nội dung đầy đủ khi agent thực sự đọc skill phù hợp; hành vi cụ thể phụ thuộc CLI.

Effort không phải một khối văn bản phải cộng thêm một số token cố định. Nó có thể làm thay đổi quá trình suy luận, số vòng công cụ và output. Việc compact/summarize/retry của CLI cũng có thể tạo lượt gọi bổ sung nếu CLI/provider thực hiện chúng.

## Cache đọc/ghi và tổng input

- Cache tái sử dụng phần context phù hợp; không xóa phần đó khỏi ý nghĩa tổng input. Cache hit có thể giảm tính toán/độ trễ/đơn giá. Không cộng cache read thêm vào một tổng input đã bao gồm nó.
- OpenAI: cached input là một phần input được báo cáo. Context dùng lại cần khớp prefix và các điều kiện của provider; cùng session không bảo đảm hit. Xem [Prompt caching](https://developers.openai.com/api/docs/guides/prompt-caching).
- Claude API phân tách `input_tokens`, `cache_creation_input_tokens`, `cache_read_input_tokens`; tổng input chuẩn hóa là tổng ba trường này. Cache write và cache read có cách tính giá riêng. Xem [Claude prompt caching](https://platform.claude.com/docs/en/build-with-claude/prompt-caching).
- Gemini/API có số input, cache, output và thinking tùy API/transport cung cấp. Không suy ra cache bằng số ký tự. Antigravity ACP có thể không công bố đủ chi tiết. Xem [Gemini token usage](https://ai.google.dev/gemini-api/docs/tokens).

Ví dụ một lượt báo tổng input 30.000, trong đó cache read 25.000: phần còn lại là 5.000; không tính thành 55.000. Hai lượt liên tiếp cùng dùng context lớn vẫn có thể báo tổng input lớn ở cả hai lượt. Cache read không đồng nghĩa input bằng 0. Tổng token không phải hóa đơn hay phần trăm quota tài khoản.

## Xem raw prompt

Vào **Luồng agent → Nhật ký raw prompt** trong phiên team. Timeline xếp theo thứ tự Harbor gửi; các worker có thể chạy song song và hoàn tất theo thứ tự khác. Chọn agent trên sơ đồ hoặc bộ lọc để xem riêng agent; bộ lọc leader bao gồm các lượt review phụ thuộc leader đó.

Chọn một dòng để xem nguyên văn prompt, thời điểm gửi có mili giây, role, provider, model/effort được cấu hình, quyền, thread/session, request và trạng thái. Các lượt có schema hiển thị schema riêng. Model `default` nghĩa là provider/CLI dùng mặc định; không giả định đã xác định được tên model thực tế. Số ký tự và byte của bản ghi không phải số input token.

- CLI: ghi ngay trước `turn/start` của Codex, user message của Claude hoặc `session/prompt` của Antigravity. Có cả `turn/steer`, lượt lập kế hoạch review, review và duyệt quyền. Đây là prompt Harbor giao cho CLI, không phải bản sao đầy đủ mọi request nội bộ CLI gửi lên provider. System prompt nội bộ, tài nguyên CLI tự đọc, cache KV và các vòng công cụ nội bộ không được dựng lại từ phỏng đoán.
- API trực tiếp: ngoài prompt Harbor, từng lần gọi model trong vòng công cụ có bản JSON riêng, gồm system instructions, tool definitions, lịch sử và tool results. Bản JSON được định dạng để đọc; dữ liệu ảnh base64 được thay bằng thông báo lược bỏ. Usage provider trả về hiện ở **Usage do API báo** khi có. Bản ghi API gắn với lượt Harbor cha, không phải một nhiệm vụ mới.
- Trạng thái “Đã gửi · chưa ghi nhận kết thúc” chỉ xác nhận đã lưu lượt dispatch, không khẳng định provider đã hoàn tất. CLI/API lỗi vẫn giữ prompt đã gửi. Nếu runner bị dừng đột ngột, có thể không có mốc kết thúc.
- Bản ghi bắt đầu từ lượt chạy sau cập nhật; không tái dựng prompt cũ. Runner team cũ nâng cấp khi đang idle ở lần tiếp tục/yêu cầu tiếp theo, giữ native history. Lượt đang chạy với runtime cũ không được giả lập log.

Log nằm ngoài hội thoại và checkpoint, không tự nạp vào prompt agent. Danh sách chỉ tải metadata; nội dung đầy đủ tải khi chọn một lượt. Poll không thay thế khung raw đang đọc. Header xác thực và environment credentials không được logger thu thập; nguyên văn do người dùng/agent đưa vào prompt vẫn được lưu theo yêu cầu audit. File log dùng quyền `0600`, thư mục `0700`, API cần đăng nhập và trả `Cache-Control: no-store`. Xóa vĩnh viễn bộ nhớ phiên cũng xóa log; tạm dừng/resume/restart giữ lại log.
