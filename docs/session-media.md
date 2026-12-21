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

Uploads are linked to their session by metadata. Agent Harbor directs new deliverables to the session output folder and keeps related filenames and directories intact. Referenced documents (including README and plans) and media can appear in Session media. Project source code and JSON configuration references are excluded from automatic collection and retained project copies, including in archived sessions. Explicit deliverables in the session output folder and user uploads remain available, including code files.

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

Tệp tải lên được gắn với đúng phiên qua thông tin lưu kèm. Agent Harbor hướng agent lưu tệp kết quả mới vào thư mục của phiên và giữ nguyên tên, cấu trúc thư mục. Tài liệu được nhắc đến (gồm README và plan) và phương tiện có thể xuất hiện trong Tệp phương tiện. App không tự thu thập mã nguồn và cấu hình JSON trong project; bản sao cũ của các tệp này cũng không còn được liệt kê, kể cả trong phiên đã lưu trữ. Tệp được chủ động xuất vào thư mục kết quả của phiên và tệp bạn gửi vẫn được giữ, kể cả tệp mã nguồn.

**Tạm dừng hoặc lưu trữ:** tệp vẫn được giữ. Trong phiên đã lưu trữ, **Tệp phương tiện** ở chế độ chỉ đọc, cho xem hoặc tải xuống nếu định dạng hỗ trợ. **Xóa phiên:** Agent Harbor xóa các tệp và bản sao do phiên quản lý. Tệp gốc trong project và bản đã tải về máy bạn không bị xóa. Hãy tải xuống tệp cần giữ trước khi xóa phiên.
