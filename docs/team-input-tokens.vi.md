# Input token và nhật ký prompt trong phiên team

[English](team-input-tokens.md)

Một câu hỏi của người dùng có thể tạo nhiều lượt gọi model. Tổng input của phiên là tổng input ở các lượt đó; không phải độ dài câu hỏi ban đầu, cũng không phải dung lượng file trên ổ đĩa.

## Các phần đi vào input

| Bước | Trưởng nhóm | Thành viên |
| --- | --- | --- |
| Khởi tạo/khôi phục hội thoại | CLI nạp cấu hình, hướng dẫn system/developer, công cụ và lịch sử riêng theo nhà cung cấp. | Tương tự, nhưng dùng hội thoại và cấu hình riêng của thành viên. |
| Ngữ cảnh Harbor | Tham chiếu vai trò và danh mục tài nguyên đã chuẩn bị; danh sách team, quy tắc điều phối/quyền và giao thức nghiệm thu. | Tham chiếu thư mục vai trò và tài nguyên của thành viên; danh sách team và quy tắc báo cáo/tham khảo trưởng nhóm. |
| Lượt công việc | Yêu cầu người dùng, tin nhắn mới, checkpoint và hướng dẫn điều phối vòng hiện tại. | Yêu cầu liên quan, tin nhắn mới, checkpoint, phân công và tiêu chí hoàn thành. |
| Tài nguyên thực sự được đọc | File dự án, skill, tài liệu, kết quả công cụ và ảnh mà CLI/model đưa vào ngữ cảnh. | Các tài nguyên thành viên đưa vào ngữ cảnh khi thực hiện nhiệm vụ. |
| Các lượt gọi model tiếp theo | Lịch sử riêng, output/tool calls trước đó, báo cáo thành viên và kết quả công cụ mới. | Lịch sử riêng, output/tool calls trước đó và kết quả công cụ mới. |

Harbor chỉ gửi lại các phần context/task/policy/checkpoint thay đổi sau khi agent đã xác nhận lượt trước. Tin nhắn dùng con trỏ của đúng native thread. Điều này giảm văn bản Harbor gửi lại; lịch sử vẫn tồn tại trong context do CLI/provider quản lý. Giữ một thread không bảo đảm cache hit.

Khi khởi tạo runtime team, Harbor chuẩn bị file vai trò `role.md` và một danh mục tham chiếu riêng cho từng agent, chỉ từ các thư viện rule/skill đã cấu hình. Danh mục được lưu ngoài prompt, theo phiên và phiên bản nội dung; không chứa nguyên văn rule hay skill. Bootstrap chỉ gửi đường dẫn ngắn cùng nguyên tắc tra cứu. Agent đọc vai trò, dùng lại hướng dẫn đã có trong context, tìm tài nguyên phù hợp trong danh mục và chỉ mở file cần thiết. TEAM ghi đường dẫn vai trò của agent khác tương đối theo thư mục cha chung. Agent API chỉ có quyền đọc tài nguyên đã được cấu hình; thư mục đã mất không chặn workspace hay tài nguyên còn tồn tại.

Khi khởi chạy CLI, Harbor dùng cấu hình và thông tin xác thực riêng của agent. Chỉ leader được cấp quyền mới nhận biến môi trường sudo của phiên hiện tại. Các thư mục tài nguyên dùng chung cấp nội dung tham chiếu cho agent được cấu hình dùng thư mục đó.

Harbor gửi bootstrap khi hội thoại chưa xác nhận hoặc tham chiếu/cấu hình thay đổi. Hội thoại cũ nhận bootstrap rút gọn một lần và giữ các mốc task, policy, checkpoint tương thích. Khi danh mục thay đổi, tham chiếu mới được gửi ở lượt yêu cầu tiếp theo, thay vì lặp danh sách skill/rule trong từng prompt. Trong cùng lượt gửi, bản sao của tin nhắn dài trùng nguyên văn tham chiếu tới bản đầy đủ đầu tiên. Mỗi tin vẫn có người gửi, người nhận, thứ tự và thời điểm. Nội dung riêng, tiêu chí nghiệm thu và tin nhắn có tham chiếu ảnh nội tuyến được gửi đầy đủ. Agent kiểm chứng cũng dùng tham chiếu với bản trùng nguyên văn của yêu cầu người dùng, phân công hoặc báo cáo đang được kiểm tra.

Fixture cục bộ 10 agent giảm tổng payload Harbor lúc khởi tạo từ 49.444 xuống 41.334 byte (−16,4%). Với ba báo cáo dài giống hệt nhau, tổng payload giảm từ 126.894 xuống 68.904 byte (−45,7%). Đây là kích thước payload Harbor. Dùng usage theo agent và nhật ký prompt để đo input tính phí và hiệu quả cache trên tác vụ thực tế.

Khởi chạy CLI, đọc cấu hình model/effort hay liệt kê file trên ổ đĩa không tự động tương đương với việc đưa toàn bộ nội dung vào model. Tài nguyên chỉ đóng góp input khi nội dung/metadata của nó được đưa vào context. Skill có thể xuất hiện qua danh mục hoặc hướng dẫn ngắn trước, rồi nội dung đầy đủ khi agent thực sự đọc skill phù hợp; hành vi cụ thể phụ thuộc CLI.

Khi lập kế hoạch cho một nhóm lượt review, mỗi phân công hoặc báo cáo dài trùng nguyên văn chỉ xuất hiện một lần trong trường tương ứng. Từng yêu cầu vẫn giữ agent, ID và tiêu chí nghiệm thu riêng. Agent kiểm chứng nhận đầy đủ yêu cầu của mình. Văn bản chứa tham chiếu ảnh nội tuyến được giữ nguyên. Agent gọi API trực tiếp có thể dùng `start_line` và `end_line` của `read_file` để đọc đúng đoạn cần thiết trong file được phép truy cập. Số dòng bắt đầu từ 1 và tính cả hai đầu. Bỏ cả hai tham số để đọc toàn bộ file.

Effort không phải một khối văn bản phải cộng thêm một số token cố định. Nó có thể làm thay đổi quá trình suy luận, số vòng công cụ và output. Việc compact/summarize/retry của CLI cũng có thể tạo lượt gọi bổ sung nếu CLI/provider thực hiện chúng.

## Cache đọc/ghi và tổng input

- Cache tái sử dụng phần context phù hợp; không xóa phần đó khỏi ý nghĩa tổng input. Cache hit có thể giảm tính toán/độ trễ/đơn giá. Không cộng cache read thêm vào một tổng input đã bao gồm nó.
- OpenAI: cached input là một phần input được báo cáo. Context dùng lại cần khớp prefix và các điều kiện của provider; cùng session không bảo đảm hit. Xem [Prompt caching](https://developers.openai.com/api/docs/guides/prompt-caching).
- Claude API phân tách `input_tokens`, `cache_creation_input_tokens`, `cache_read_input_tokens`. Tổng input chuẩn hóa là tổng ba trường này. Cache write và cache read có cách tính giá riêng. Khi gọi Claude API trực tiếp cho team, Harbor yêu cầu cache 5 phút ở lượt nối tiếp hoặc lượt dùng công cụ nếu chưa đủ 5 phút kể từ lúc gửi request trước. Khoảng này tính cả thời gian model tạo phản hồi và thời gian chạy công cụ. Harbor lưu mốc gửi khi kết nối lại. Lượt đầu độc lập và lượt tiếp tục sau thời gian dài bắt đầu mà không yêu cầu ghi cache. Ghi cache có thể tốn thêm phí. Cache hit phụ thuộc prefix, model và trạng thái cache của provider. [Claude prompt caching](https://platform.claude.com/docs/en/build-with-claude/prompt-caching).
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
