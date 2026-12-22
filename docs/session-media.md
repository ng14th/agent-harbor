# Session media · Tệp phương tiện

[English](#session-files-and-storage) · [Tiếng Việt](#tệp-phương-tiện-và-nơi-lưu)

## Session files and storage

Open **Session tools → Session media** in a Terminal Agent or Team session. Images, video, and playable audio have separate tabs; source code and documents such as Python and JSON appear under **Other**. Code previews show plain text and never run the file.

Files live on the **Agent Harbor host that executes the session**, not on the browser device. For SSH sessions, this is the remote host. The default data directory is `~/.local/share/terminal-monitor` for the service account. If `DATA_DIR` is configured, use that location instead.

| File origin | Location under the data directory |
| --- | --- |
| Images pasted or uploaded to the session | `images/<attachment-id>.<ext>` |
| Other files uploaded to the session | `images/<attachment-id>/<original-name>` |
| New agent deliverables saved to the session output folder | `session-media/<session-key>/output/<relative-path>` |
| Managed copies of files the session references in its project | `session-media/<session-key>/artifacts/<relative-path>` |

Uploads are linked to their session by metadata. Agent Harbor directs new deliverables to the session output folder and keeps related filenames and directories intact. Files inside Git repositories are excluded from automatic collection and retained project copies, including README, plans, documentation and assets mentioned in code-change logs. This also applies to older copies and archived sessions. To share a requested document or media deliverable from a repository task, save it in the session output folder. Explicit session output and user uploads remain available, including code files. Referenced documents and media outside Git repositories can still be collected.

Clicking a workspace Markdown link still opens the document reader even when the file is excluded from the media list. Exclusion controls automatic collection, not explicit document viewing.

Attachment links such as `harbor-file:` open the file viewer from the terminal, including when the CLI splits the attachment ID across indented lines on a narrow screen.

**Pause or archive:** stored files are retained. In an archived session, **Session media** is read-only: preview or download where supported. **Delete session:** Agent Harbor removes the files and copies it manages for that session. Original project files and copies you've already downloaded are not deleted. Download anything you need to keep before deleting the session.

---

## Tệp phương tiện và nơi lưu

Trong phiên Terminal Agent hoặc Team, mở **Công cụ phiên → Tệp phương tiện**. Ảnh, video và âm thanh có tab riêng; có thể nghe ngay trong phiên. Mã nguồn và tài liệu như Python, JSON nằm trong **Khác**. Bản xem trước mã nguồn chỉ hiển thị văn bản, không chạy tệp.

Tệp nằm trên **máy chủ Agent Harbor thực thi phiên**, không phải máy đang mở trình duyệt. Với phiên SSH, đó là máy từ xa. Thư mục dữ liệu mặc định là `~/.local/share/terminal-monitor` của tài khoản chạy dịch vụ. Nếu đã cấu hình `DATA_DIR`, dùng đường dẫn đã cấu hình.

| Nguồn tệp | Vị trí bên trong thư mục dữ liệu |
| --- | --- |
| Ảnh dán (paste) hoặc tải lên phiên | `images/<mã-tệp>.<đuôi>` |
| Tệp khác tải lên phiên | `images/<mã-tệp>/<tên-gốc>` |
| Tệp kết quả mới agent lưu vào thư mục của phiên | `session-media/<mã-phiên>/output/<đường-dẫn-tương-đối>` |
| Bản sao do Agent Harbor lưu của tệp được phiên nhắc đến trong project | `session-media/<mã-phiên>/artifacts/<đường-dẫn-tương-đối>` |

Tệp tải lên được gắn với đúng phiên qua thông tin lưu kèm. Agent Harbor hướng agent lưu tệp kết quả mới vào thư mục của phiên và giữ nguyên tên, cấu trúc thư mục. App không tự thu thập tệp nằm trong Git repo, gồm README, plan, tài liệu và ảnh được nhắc trong log code change. Quy tắc này áp dụng cả bản sao cũ và phiên đã lưu trữ. Tài liệu hoặc phương tiện được yêu cầu tạo riêng trong công việc repo cần lưu vào thư mục kết quả của phiên để xuất hiện trong danh sách. Tệp xuất riêng và tệp bạn gửi vẫn được giữ, kể cả tệp mã nguồn. Tài liệu và phương tiện được nhắc đến ngoài Git repo vẫn có thể được thu thập.

Bấm trực tiếp link Markdown trong workspace vẫn mở được trình đọc tài liệu, kể cả khi file không có trong danh sách phương tiện. Bộ lọc chỉ chặn tự thu thập, không chặn việc chủ động xem tài liệu.

Link đính kèm như `harbor-file:` mở trình xem file từ terminal, kể cả khi CLI ngắt mã đính kèm thành nhiều dòng có thụt lề trên màn hình hẹp.

**Tạm dừng hoặc lưu trữ:** tệp vẫn được giữ. Trong phiên đã lưu trữ, **Tệp phương tiện** ở chế độ chỉ đọc, cho xem hoặc tải xuống nếu định dạng hỗ trợ. **Xóa phiên:** Agent Harbor xóa các tệp và bản sao do phiên quản lý. Tệp gốc trong project và bản đã tải về máy bạn không bị xóa. Hãy tải xuống tệp cần giữ trước khi xóa phiên.

## Local playback and thumbnails

The local Node server accepts 4 MiB binary chunks with eight upload slots. It checks repeated chunks against acknowledged bytes. A cancelled draft is discarded and abandoned drafts expire after 30 minutes. Up to twelve authenticated audio or video streams can use single HTTP byte ranges. The 64 MiB file limit still applies.

The gallery requests metadata and visible thumbnails only. Each thumbnail uses a checked file descriptor, with one low-priority Node child at a time, a five-second timeout, and one decoder thread requested. The server caches up to 96 results by file revision. JPEG output fits within 256 × 256 pixels and 64 KiB. The optional sharp package handles raster images up to 16 MiB and 32 megapixels.

Server video posters are optional. Set `HARBOR_FFMPEG` to a trusted FFmpeg executable path to enable the bounded decoder (first half of the clip, up to 1 MiB). If it cannot produce a poster, the local gallery tries a small browser-decoded JPEG via the authenticated HTTP Range stream for the visible clip; it stops on navigation or after seven seconds, with at most three concurrent thumbnail jobs. The browser may request additional ranges depending on the video container and decoder. Unsupported formats, SSH sessions and unavailable thumbnails still show file icons. Set `HARBOR_MEDIA_BINARY=0` before startup to use legacy transfers and icons.

## Phát nội dung và ảnh thu nhỏ trên máy chủ cục bộ

Gallery chỉ lấy danh sách và ảnh thu nhỏ cho các ô đang hiển thị. Khi mở âm thanh hoặc video, trình duyệt có thể yêu cầu từng đoạn qua HTTP Range. Giới hạn mỗi tệp vẫn là 64 MiB. Tệp tạm không dùng hết hạn sau 30 phút.

Ảnh thu nhỏ dùng gói sharp tùy chọn. Có thể đặt `HARBOR_FFMPEG` trỏ tới tệp thực thi FFmpeg tin cậy để tạo ảnh đại diện trên máy chủ; bộ giải mã chỉ đọc tối đa nửa đầu video và không quá 1 MiB. Nếu không có ảnh đại diện, gallery cục bộ thử tạo JPEG từ video đang hiển thị qua HTTP Range đã xác thực, tối đa ba tác vụ cùng lúc và bảy giây mỗi lần; hủy khi rời gallery. Trình duyệt có thể yêu cầu thêm các đoạn dữ liệu tùy định dạng. Nếu trình duyệt không hỗ trợ, không tạo được ảnh hoặc đang dùng SSH, gallery giữ biểu tượng tệp. Đặt `HARBOR_MEDIA_BINARY=0` trước khi khởi động để dùng cơ chế truyền cũ.
