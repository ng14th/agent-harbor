# Solution Design Report

## Analysis

Đề xuất ngày 2026-12-13, dựa trên mã nguồn và phép đo chỉ đọc tại workspace này. Đây là thiết kế, chưa phải kết quả migration hay benchmark 50 server.

**Cập nhật triển khai:** sau yêu cầu dùng Rust cho lớp OS/CLI, phân công đã điều chỉnh: Go quản lý SSH transport; Rust đảm nhiệm host metrics và PTY attach; Node giữ nghiệp vụ và adapter. Các bảng dưới đây là đánh giá ban đầu. Kết quả, ranh giới đã chuyển và phần Windows native còn lại được ghi riêng tại [native-runtimes.md](native-runtimes.md).

**Mục tiêu:** giữ UI JavaScript; ưu tiên tốc độ, RAM và dung lượng cài đặt; chạy Windows native và WSL2, macOS, Linux; kết nối đồng thời 50 server. Chọn ngôn ngữ theo nhiệm vụ và thư viện thực tế, không dùng một ngôn ngữ cho mọi phần hoặc thêm đủ bốn runtime chỉ để có đủ công nghệ.

**Giả định:** 50 server là 50 kết nối được duy trì, chưa đồng nghĩa 50 team chạy nhiều agent đồng thời. Windows native cần PowerShell/CMD; WSL2 là một môi trường Linux riêng. Phiên terminal phải tiếp tục chạy khi browser, gateway hoặc SSH kết nối lại. Không hứa phiên sống qua reboot hoặc tiến trình giữ phiên bị crash. Cần chốt phiên bản OS hỗ trợ trong ma trận phát hành; không hiểu “Windows chạy tất cả” là mọi phiên bản Windows cũ.

Không có ngôn ngữ tự bảo đảm tương thích 100%. Tiêu chí hoàn thành là tất cả tính năng bắt buộc vượt kiểm thử trên từng OS được công bố, kể cả shell, provider CLI, credential, đường dẫn và service lifecycle. Không tìm thấy file CODEX tại các vị trí của skill; áp dụng hướng dẫn CODEX/AGENTS người dùng cung cấp và quy tắc RTK.

### Phân công theo nhiệm vụ

| Nhiệm vụ | Lựa chọn ưu tiên | Phạm vi và lý do | Điều kiện kiểm chứng |
| --- | --- | --- | --- |
| UI web/mobile, xterm, diff, ảnh toàn màn hình, iframe preview | JavaScript hiện tại | Giữ DOM/xterm; sửa rendering, cache, font và viewport tại UI. TypeScript có thể giúp bảo trì nhưng không tự giảm RAM runtime. | Mobile/desktop, Unicode, resize, lịch sử dài, chuyển phiên, quay về terminal. |
| API ứng dụng, đăng nhập, phân quyền, review/approve, cấu hình | Node.js hiện tại | Giữ nghiệp vụ đã có, tránh nhân đôi trạng thái và viết lại không có lợi ích đo được. | Hành vi API và kiểm soát quyền giữ nguyên; approve gắn đúng server/repo/revision, từ chối dữ liệu đã thay đổi. |
| Agent provider adapters, tool calls, team scheduling, resume/approval | Node.js hiện tại | Tận dụng adapter đang hoạt động; mạng và thời gian model thường chi phối. Tối ưu lịch sử và persistence trước. | Resume đúng native session, pause/stop, stream, tool approval; không lẫn dữ liệu giữa team/server. |
| Duy trì 50 SSH link, heartbeat, reconnect, multiplex, giới hạn hàng đợi | Go trong dịch vụ transport | Một tiến trình trên gateway quản lý nhiều kết nối, có timeout/cancel riêng từng server. Go là lựa chọn thực dụng cho phần I/O này, không phải điều kiện bắt buộc để đạt 50. | So với Node baseline: 50 link, server chậm/mất mạng, fairness giữa terminal và tải file, không tăng bộ nhớ vô hạn. |
| Dịch vụ nhỏ trên từng host: PTY/process/session, file, gọi Git | Cùng binary Go, module theo OS | Chia sẻ transport/protocol với gateway; không khởi tạo cả web app trên từng server. Gọi Git hệ thống an toàn, không viết lại Git. | Unix PTY/tmux; Windows ConPTY; detach/reattach, exit, resize, Ctrl-C, terminal TUI, process tree. |
| Monitoring CPU/RAM/Disk | Go trong host agent | Dùng gopsutil, lấy một snapshot dùng chung cho nhiều viewer; không thêm daemon chỉ để đo metrics. | Theo đúng ý nghĩa metric từng OS; phân biệt RAM hệ thống với RAM ứng dụng, filesystem và quyền truy cập. |
| Web preview, ảnh và file qua remote | Go vận chuyển stream; Node giữ quyền truy cập và logic ứng dụng | Truyền binary theo chunk với backpressure; hạn chế buffer/base64. Việc rewrite HTML cần buffer có giới hạn riêng; không giả định mọi response đều stream nguyên trạng. | Auth, loopback scope, giới hạn kích thước, redirect, hủy request; preview isolation và asset URL giữ đúng. |
| Ảnh thông thường: hiển thị, resize, thumbnail, đổi định dạng | Browser hiện có; Node + sharp nếu cần xử lý trên server | Hiện đã resize bằng canvas. Thêm Python chỉ cho ảnh thông thường chưa có lợi ích rõ; sharp dùng libvips native. | Benchmark ảnh đại diện, tổng RAM native + JS, pixel/size limits, định dạng và gói cài theo OS. |
| OCR, computer vision, phân tích ảnh bằng model; STT cục bộ khi được yêu cầu | Python worker tùy chọn | Chọn theo engine/model đã benchmark, có thể dùng Pillow và thư viện CV/ML phù hợp. Khởi động khi có tác vụ, giới hạn số job và tải model ở nơi cần thiết. | Chất lượng đầu ra, cold start, peak RAM/VRAM, codec/model/OS support, kích thước dependency. |
| CPU nặng đã xác định: parsing/indexing/nén hoặc thuật toán xử lý dữ liệu riêng | Rust helper/library khi profile chứng minh cần | Kiểm soát cấp phát, không có GC; thích hợp khi cần tối ưu thuật toán cụ thể. Không thêm một Rust daemon để làm trùng transport Go. | Benchmark cùng dữ liệu so với native library có sẵn; tính cả copy/IPC, build và phân phối đa OS. |

Go có thư viện PTY hỗ trợ Unix và Windows ConPTY: [go-pty](https://github.com/aymanbagabas/go-pty). Đây là ứng viên cần đánh giá bằng spike, không phải chứng nhận toàn bộ terminal của project đã chạy Windows. Rust cũng có lựa chọn đa nền tảng [portable-pty](https://docs.rs/portable-pty/latest/portable_pty/); có thể thay Go cho cả host runtime nếu thử nghiệm cho thấy lợi ích đáng kể, tránh chia đôi cùng một trách nhiệm.

[gopsutil](https://github.com/shirou/gopsutil) hỗ trợ các OS mục tiêu nhưng một số trường có khác biệt/không khả dụng. [sharp](https://sharp.pixelplumbing.com/) đã cung cấp xử lý ảnh native trong Node; [Pillow](https://pillow.readthedocs.io/en/stable/) là lựa chọn Python cho thao tác ảnh, không có nghĩa Python mặc định nhanh hơn cho mọi tác vụ ảnh. Voice hiện dùng nhận dạng của browser; chưa có nhu cầu kỹ thuật buộc phải thêm backend Python.

### Bằng chứng trong project

- `server/modules/servers/servers.js`: giới hạn 16 server lưu; remote launcher dùng lệnh POSIX `cd ... && exec node server/ssh-worker.js`. Tăng con số thành 50 chưa giải quyết tương thích Windows hoặc khả năng chịu tải.
- `server/ssh-worker.js`: khởi tạo `createMonitor`, gồm backend HTTP trên remote rồi bridge API/WS. Cơ hội lớn là thay bằng host agent gọn theo capability, tránh khởi tạo phần không cần dùng.
- `server/modules/terminals/terminals.js`: phụ thuộc tmux và nhiều lệnh `execFileSync`; phần này đang cần thiết kế riêng cho Windows native. Language compile đa OS không chuyển được tmux thành ConPTY tự động.
- `server/modules/workspace/web-preview.js`: gom response, encode base64 qua JSON, rồi decode. Base64 tăng khoảng một phần ba payload chưa tính JSON/copy; stream binary có thể giảm cấp phát và thời gian chờ.
- `server/modules/teams/team-runner.js`, `server/modules/teams/teams.js`: giữ/đọc lịch sử và ghi lại cả state JSON đồng bộ. Cần tách summary khỏi transcript, phân trang và cập nhật tăng dần trước khi nghĩ đến đổi ngôn ngữ điều phối.
- `apps/admin/src/features/workspace/images.js`: cache ảnh giới hạn theo số lượng, chưa theo byte. `apps/admin/src/main.js` polling/render nhiều phần; giảm công việc không hiển thị có lợi cả mobile lẫn gateway.
- `Dockerfile` đã multi-stage và prune dev dependencies. Cần tối ưu gói native release riêng; không cần thêm một multi-stage build tương tự nữa.

Snapshot tại máy phát triển: `dist` khoảng 840 KiB; `node_modules` 96 MiB; riêng `node-pty` khoảng 62 MiB, trong đó prebuild Windows x64/arm64 chiếm gần 58 MiB. Đóng gói đúng OS/architecture có thể bỏ phần không dùng khỏi **bản phát hành**, sau khi kiểm tra dependency, quyền executable và license. Đây là tiết kiệm disk, không phải 58 MiB RAM. Không xóa dependency trong workspace đang chạy để đạt số đo đẹp.

Một snapshot process cho thấy web service Node khoảng 159 MiB RSS; chưa phải đo idle có kiểm soát hoặc tải 50 server. Không cộng RSS rồi coi đó là bộ nhớ vật lý chính xác vì có shared pages; số này cũng không đại diện RAM của browser, toàn bộ CLI/provider hoặc remote hosts.

## Implementation Steps

1. **Baseline và đóng gói trước migration.** Đo gateway, host worker, browser và provider riêng; ghi CPU/RSS/working set/PSS khi OS cho phép, p50/p95 latency, network bytes và disk package. Tạo release đúng OS/CPU chỉ mang runtime dependencies cần thiết. Verify: cold start, PTY addon, helper executable và full smoke flow trên từng gói.
2. **Sửa bottleneck Node/UI hiện có.** Thay I/O đồng bộ tại hot path; dùng snapshot chung, chỉ refresh phần đang hiển thị; phân trang transcript, tránh ghi toàn bộ state mỗi event; cache ảnh theo byte. Verify bằng test hành vi và so sánh profile cùng workload, không thay persistence khi chưa kiểm tra crash/recovery.
3. **Spike host agent Go.** Tạo prototype cho PTY/session, metrics và remote handshake trên Windows native, WSL2, macOS, Linux. Dùng cùng binary cho các mode transport/host cần thiết, nhưng tách lifetime tiến trình giữ phiên khỏi SSH bridge. Verify: đóng browser, ngắt SSH, restart gateway rồi nối lại không mất terminal.
4. **Tách transport và remote worker từng phần.** Node giữ API/auth/team/provider adapters; Go nhận phần kết nối và host I/O qua protocol có version/capability, cancellation, stream IDs, queue bounds và lỗi rõ ràng. Pilot một host; giữ fallback worker cũ để rollback. Không chạy cả hai backend giữ cùng một session.
5. **Tăng dần 5 → 20 → 50 server.** Bỏ giới hạn 16 theo thay đổi đã kiểm thử; stagger connect, reconnect có jitter, timeout riêng, fairness và backpressure. Verify một host không phản hồi không chặn các host khác; không sai scope server/session/repo.
6. **Bổ sung xử lý chuyên biệt khi có nhu cầu.** Python cho OCR/CV/STT thật sự cần backend; Rust chỉ cho bottleneck CPU/memory đã đo. Worker optional, có job queue hữu hạn, timeout và idle policy. Không cài model hoặc khởi động Python trên cả 50 host mặc định.

### Ma trận nghiệm thu

| Phạm vi | Kiểm tra bắt buộc |
| --- | --- |
| OS | Windows native với PowerShell và CMD; WSL2 như Linux target riêng; macOS; Linux. Chốt version/architecture được phát hành, Windows Server nếu triển khai thực tế cần. |
| Phiên | Unicode/tiếng Việt, ANSI/TUI, resize, Ctrl-C/EOF, exit code, disconnect/reconnect, nhiều viewer và quyền điều khiển resize. |
| Nghiệp vụ | Agent/team, native resume, review/approve theo revision, ảnh, preview, voice browser, auth và phân quyền. |
| Đa server | 50 idle links; 50 links với 1/10/30 terminal phát output; thêm test 50 terminal hoạt động nếu đó là tải cam kết. Test team 2/6 agent riêng, không suy ra từ số connection. |
| Mạng và tải lớn | RTT đại diện 20/100 ms; packet loss/drop bằng công cụ mô phỏng; preview/file lớn đồng thời terminal; cancel; reconnect storm; host nâng cấp lệch version. |
| Tài nguyên | RAM từng thành phần, queue/cache plateau trong soak test, CPU idle/load, disk artifact và dữ liệu tăng trưởng; kết quả trước/sau trên cùng phần cứng và dữ liệu. |

Ngưỡng latency, RAM và thời lượng soak phải ghi thành tiêu chí sau baseline. Không hứa trước mức giảm phần trăm hoặc số MB không có benchmark. Điều kiện chọn Go thay worker hiện tại là đủ tính năng trên OS mục tiêu và cải thiện có ý nghĩa so với chi phí thêm tiến trình/binary.

## Applied Knowledge, Patterns, And Trade-offs

### Ranh giới trách nhiệm và triển khai

```mermaid
flowchart TD
    UI[Browser: JavaScript + xterm] --> APP[Node: API, auth, review, agents, teams]
    APP --> IO[Go: connection manager và streaming]
    IO -->|SSH, protocol có version| HOST[Go host agent trên từng server]
    HOST --> PTY[Session service: Unix PTY hoặc Windows ConPTY]
    HOST --> DATA[Files, system Git, CPU/RAM/Disk, preview]
    APP -->|Khi có job| PY[Python: OCR, CV, STT tùy chọn]
    APP -. Khi benchmark chứng minh cần .-> RS[Rust: helper CPU chuyên biệt]
```

Đây là kiến trúc module với ranh giới I/O rõ ràng, không cần Kubernetes, Redis hoặc tách microservice cho từng tính năng. Giữ một nguồn sự thật cho auth, account, review và team trong Node. Go chịu trách nhiệm thực thi host/transport, không quyết định thay quyền nghiệp vụ. Các adapter agent từ Node vẫn có thể cần runtime Node trên host thực thi trong giai đoạn chuyển đổi; không hứa chỉ cần một binary là chạy được mọi provider.

Tận dụng OpenSSH và hành vi known-hosts, credential, jump host, proxy đang có. Go quản lý process/stream trước; đổi luôn SSH stack sẽ tạo thêm rủi ro tương thích không cần thiết. Remote Windows cần launcher/quoting/đường dẫn riêng, không dùng nguyên chuỗi shell POSIX. Handshake trả platform, protocol version và capability; tính năng thiếu phải báo rõ trên đúng server.

Mỗi host có session service bền hơn kết nối SSH: Unix có thể giữ tmux trong giai đoạn đầu; Windows cần service/process sở hữu ConPTY độc lập với gateway. Dùng Unix socket có quyền hạn chế hoặc Windows named pipe có ACL. Cài lifecycle bằng launchd/systemd/Windows service theo OS; kiểm tra user profile, credential và quyền thực thi khi chạy dưới service account. WSL2 có hostname/đường dẫn/network và filesystem scope riêng, không tự gộp với Windows host.

Theo [Microsoft ConPTY](https://learn.microsoft.com/en-us/windows/console/creating-a-pseudoconsole-session), host phải quản lý I/O và handle lifetime; đóng pseudoconsole sẽ kết thúc ứng dụng gắn với nó. Vì vậy giữ kết nối không đồng nghĩa giữ phiên, và thư viện PTY không thay thế thiết kế session service.

### Những đánh đổi được chấp nhận

- Giữ Node cho nghiệp vụ và adapter giúp giảm rủi ro mất tính năng; đổi lại gateway vẫn có Node runtime. Đánh giá lợi ích **tổng** Node + Go + SSH so với hiện tại, không chỉ đo một Go process.
- Go phù hợp phần I/O và triển khai service, nhưng có GC. [Go GC guide](https://go.dev/doc/gc-guide) mô tả memory limit là soft limit; vẫn phải giới hạn buffer, concurrency và native/child process memory. Không coi một biến cấu hình là giới hạn RAM toàn hệ thống.
- Rust không có GC theo [cơ chế ownership](https://doc.rust-lang.org/stable/book/ch04-00-understanding-ownership.html), nhưng vẫn có allocator, buffer và leak có thể xảy ra. Không bảo đảm mọi tác vụ Rust nhanh hơn Go hoặc thư viện C/C++ được gọi từ Node/Python.
- Python được ưu tiên khi hệ sinh thái engine/model giải quyết đúng bài toán ảnh/âm thanh. Giá phải trả là dependency, cold start, RAM model và packaging từng nền tảng; worker chạy theo nhu cầu thay vì là dịch vụ bắt buộc mọi host.
- Chuẩn hóa framing/stream/backpressure giúp giảm copy qua SSH; thêm protocol đồng nghĩa phải kiểm tra version skew, cancellation, quyền và giới hạn dữ liệu. Giữ sandbox/loopback policy của preview; hỗ trợ cookie, WebSocket/HMR hoặc service worker là công việc riêng cần kiểm tra, không tự có nhờ đổi language.

Các provider cũng có ma trận OS riêng: [Codex Windows](https://developers.openai.com/codex/windows/), [Claude Code setup](https://code.claude.com/docs/en/setup), [Gemini CLI installation](https://geminicli.com/docs/get-started/installation/). Phải khóa phiên bản và kiểm tra adapter cụ thể; không suy ra “app chạy Windows” thành “mọi CLI và plugin đều đủ tính năng trên mọi Windows”.

## Performance, Scalability, And Trade-off Summary

**Đề xuất:** JavaScript cho UI; Node cho nghiệp vụ và điều phối; Go cho connection manager và host I/O; Python chỉ cho tác vụ ảnh/âm thanh cần engine chuyên biệt; Rust dành cho bottleneck CPU/memory được chứng minh. Lựa chọn từng phần phải dựa trên tính năng, thư viện, tổng chi phí vận hành và benchmark, không dựa vào bảng xếp hạng ngôn ngữ chung.

50 kết nối chủ yếu đặt yêu cầu về cô lập lỗi, giới hạn hàng đợi, polling và quản lý lifecycle. Node cũng có thể đáp ứng workload I/O này nếu thiết kế đúng; lý do thử Go là host agent gọn, ranh giới hệ thống đa OS và vận chuyển hiệu quả hơn, không phải Node có giới hạn 50. WAN/SSH và model vẫn có thể chi phối thời gian phản hồi.

Ưu tiên giảm disk bằng gói release đúng nền tảng, bỏ dependency dev khỏi bản phát hành và không nhân bản toàn bộ backend trên mỗi remote worker. Ưu tiên RAM bằng queue/cache có giới hạn, transcript phân trang, streaming, ít polling và worker tùy chọn. Không mặc định dừng provider idle để giảm RAM nếu chưa chứng minh resume đúng và chấp nhận đánh đổi độ trễ.

Đánh giá ban đầu đã xác minh cấu trúc và bottleneck trong mã, dependency/build, giới hạn server và snapshot tài nguyên; đã đối chiếu tài liệu thư viện/OS liên quan. Kết quả triển khai Go/Rust tiếp theo và các giới hạn chưa xử lý được ghi tại [native-runtimes.md](native-runtimes.md). Các thay đổi UI có sẵn và demo tạm người dùng đang test được giữ nguyên.
