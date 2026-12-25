# Sơ đồ kết nối hạ tầng

Sơ đồ mô tả code hiện tại trên nhánh `refactor/architech`, sau khi tổ chức lại
thư mục ngày 2026-12-14. Các khối biểu diễn thành phần và tiến trình; nhãn trên
đường nối biểu diễn giao thức hay thao tác. Các thành phần cùng tiến trình được
ghi rõ trong sơ đồ và phần giải thích.

JavaScript là ngôn ngữ dùng ở cả frontend và backend. Trình duyệt chạy frontend;
Node.js chạy backend. Go và Rust được biên dịch thành hai chương trình con mà
Node khởi tạo khi cần.

## 1. Trình duyệt và máy chạy ứng dụng

Sơ đồ này thể hiện chế độ có đủ binary native. Người dùng có thể chọn máy local
hoặc một máy SSH trong cùng giao diện.

```mermaid
flowchart TB
    subgraph client["Máy người dùng"]
        browser["Trình duyệt<br/>JavaScript + HTML/CSS<br/>UI, xterm, ảnh, tài liệu, giọng nói"]
    end

    subgraph gateway["Máy chạy Agent Harbor"]
        node["Node.js + Express + WebSocket<br/>server/index.js<br/>Auth, tài khoản, team, API, phân quyền"]
        rust["Rust: harbor-host<br/>native/host<br/>Metrics và PTY attach"]
        go["Go: harbor-transport<br/>native/transport<br/>Quản lý tối đa 50 tiến trình SSH"]
        tmux["tmux<br/>Giữ các phiên terminal"]
        session["Shell / agent CLI / team runner<br/>Chạy trong phiên tmux"]
        api["Provider adapter JavaScript<br/>Chạy bằng Node.js<br/>Agent session / API terminal"]
        data[("SQLite và file dữ liệu<br/>Tài khoản, phiên, ảnh, lịch sử")]
        workspace["Thư mục làm việc + Git<br/>File, tài liệu, diff và review"]
        preview["Web dev server của dự án<br/>Loopback trên máy local"]
        os["Hệ điều hành<br/>CPU, RAM, filesystem"]
    end

    provider["Dịch vụ AI bên ngoài<br/>OpenAI / Anthropic / Google / endpoint cấu hình"]
    remote["Máy SSH từ xa<br/>Chi tiết ở sơ đồ 2"]

    browser <-->|"HTTP(S): trang web và REST API"| node
    browser <-->|"WS(S): terminal và cập nhật team"| node
    node <-->|"JSONL qua stdin/stdout"| rust
    node <-->|"JSONL qua stdin/stdout"| go
    node -->|"Tạo, liệt kê, dừng phiên"| tmux
    rust <-->|"PTY: tmux attach, input, output, resize"| tmux
    rust -->|"Đọc metrics"| os
    tmux -->|"Khởi chạy và giữ tiến trình"| session
    session -->|"Khi chạy API terminal hoặc team dùng API"| api
    session <-->|"Agent CLI gọi dịch vụ"| provider
    api <-->|"HTTPS: yêu cầu model và kết quả"| provider
    node <-->|"Đọc và ghi"| data
    node <-->|"File API và lệnh Git"| workspace
    session <-->|"Công cụ của agent"| workspace
    node <-->|"HTTP proxy qua quyền preview"| preview
    go <-->|"Qua tiến trình OpenSSH; chi tiết bên dưới"| remote
```

- **Node giữ nghiệp vụ:** xác thực, tài khoản, kiểm soát quyền, điều phối team,
  provider adapter, ảnh, tài liệu, review và web preview.
- **Rust giữ PTY attach và metrics:** Node vẫn tạo/quản lý phiên bằng tmux.
  Ngắt kết nối trình duyệt sẽ đóng attach; phiên tmux có thể tiếp tục chạy.
- **Go giữ transport SSH:** Node vẫn kiểm tra profile, định tuyến RPC và các
  kênh WebSocket. Go quản lý I/O và vòng đời các tiến trình SSH.
- **Dữ liệu ở máy đang thực thi:** máy local và mỗi máy SSH có database,
  thư mục dữ liệu và phiên riêng. Profile tài khoản có thể được cấu hình dùng
  chung; ranh giới phiên không có nghĩa mọi profile luôn độc lập.
- Browser lấy ảnh, tài liệu và preview qua API/proxy của Node. Browser không
  kết nối trực tiếp vào stdin/stdout của Go hoặc Rust.

## 2. Đường kết nối tới máy SSH từ xa

Go chạy ở máy gateway; remote companion vẫn là Node.js. OpenSSH thực hiện
xác thực SSH, kiểm tra known_hosts và kết nối Jump Host/proxy theo cấu hình.

```mermaid
flowchart LR
    browser["Trình duyệt<br/>Chọn serverId"]

    subgraph gateway["Máy gateway"]
        node["Node.js<br/>Auth và định tuyến theo server"]
        go["Go harbor-transport<br/>Một manager, nhiều kết nối"]
        ssh["Tiến trình OpenSSH<br/>Một tiến trình mỗi kết nối"]
    end

    subgraph remote["Một máy SSH từ xa"]
        sshd["SSH server / sshd"]
        subgraph remoteNode["Một tiến trình Node.js remote"]
            worker["SSH companion<br/>server/ssh-worker.js<br/>Bridge JSONL sang HTTP/WS"]
            api["Backend riêng cho companion<br/>server/index.js<br/>Listener tại 127.0.0.1, cổng động"]
        end
        rust["Rust harbor-host<br/>Nếu có binary trên máy remote"]
        tmux["tmux + shell / agent / team"]
        files[("Database và dữ liệu remote<br/>Workspace, ảnh, tài liệu")]
        preview["Web dev server remote<br/>Loopback"]
    end

    browser <-->|"HTTP(S) / WS(S)"| node
    node <-->|"JSONL: ssh-open, ssh-send, sự kiện"| go
    go <-->|"stdin/stdout: JSONL RPC"| ssh
    ssh <-->|"Kết nối SSH mã hóa"| sshd
    sshd -->|"Chạy node server/ssh-worker.js"| worker
    worker <-->|"HTTP/WS loopback + cookie nội bộ"| api
    api <-->|"JSONL qua stdin/stdout"| rust
    api -->|"Tạo và quản lý phiên"| tmux
    rust <-->|"PTY attach và terminal I/O"| tmux
    api <-->|"API nghiệp vụ"| files
    api <-->|"HTTP preview proxy"| preview
```

Phản hồi RPC và sự kiện socket đi ngược lại trên cùng đường stdio/SSH.
Worker giới hạn endpoint được gọi; browser không truy cập trực tiếp cổng
backend nội bộ trên remote. Worker gọi `createMonitor()` để khởi tạo backend
ngay trong cùng tiến trình Node.js. Mỗi remote backend sử dụng native binary và
dependency được cài trên chính máy đó; binary Rust ở gateway không cung cấp
PTY hay metrics thay cho máy remote.

Preview và ảnh remote hiện vẫn đi qua API được giới hạn theo phiên và payload
JSON/base64 khi cần. Binary streaming là phần phát triển tiếp, chưa nằm trong
đường kết nối hiện tại.

## 3. Build và đóng gói

Go/Rust SDK cần trên máy build. Máy chạy gói phát hành dùng các binary đã biên
dịch, cùng Node.js và dependency hệ thống cần cho tính năng được sử dụng.

```mermaid
flowchart LR
    subgraph source["Mã nguồn"]
        ui["src/ + common/<br/>JavaScript, CSS và assets"]
        backend["server/ + common/<br/>JavaScript backend"]
        go["native/transport/<br/>Go"]
        rust["native/host/<br/>Rust"]
    end

    subgraph build["Máy build"]
        vite["Vite<br/>npm run build"]
        goBuild["Go compiler"]
        cargo["Cargo / Rust compiler"]
    end

    dist["dist/<br/>Frontend đã bundle"]
    binaries["native-bin/platform-arch/<br/>harbor-transport + harbor-host"]
    package["Gói phát hành<br/>npm run package:release"]
    runtime["Máy chạy ứng dụng<br/>Node.js + native binaries<br/>tmux, OpenSSH, Git và agent CLI theo nhu cầu"]

    ui --> vite --> dist
    go --> goBuild --> binaries
    rust --> cargo --> binaries
    backend --> package
    dist --> package
    binaries --> package
    package --> runtime
```

`npm run build:native` điều phối cả Go compiler và Cargo. Dockerfile cũng build
frontend và hai binary trong các build stage, rồi đưa kết quả vào runtime image.
`common/` là code được import ở cả hai phía, không phải một service mạng riêng.

## 4. Vị trí code và chế độ chạy

| Thành phần | Vị trí code | Giao tiếp chính |
| --- | --- | --- |
| Frontend JavaScript | [`apps/admin/src/main.js`](../apps/admin/src/main.js), [`apps/admin/src/features/`](../apps/admin/src/features/) | REST và WebSocket tới Node |
| Backend Node.js | [`server/index.js`](../server/index.js), [`server/modules/`](../server/modules/) | HTTP/WS, filesystem, database và tiến trình con |
| Adapter native của Node | [`server/runtime/native-runtime.js`](../server/runtime/native-runtime.js) | JSONL trên stdin/stdout |
| Go SSH transport | [`native/transport/main.go`](../native/transport/main.go) | Quản lý các tiến trình OpenSSH và chuyển frame |
| Rust host | [`native/host/src/main.rs`](../native/host/src/main.rs) | Metrics hệ điều hành và native PTY |
| Remote companion Node.js | [`server/ssh-worker.js`](../server/ssh-worker.js) | SSH stdio tới HTTP/WS loopback |
| Dữ liệu SQLite | [`server/infrastructure/store.js`](../server/infrastructure/store.js) | File `monitor.sqlite` trong thư mục dữ liệu |
| Code dùng chung | [`common/`](../common/) | Import trực tiếp vào frontend/backend |

Go và Rust không mở cổng RPC công khai; Node sở hữu các pipe giao tiếp với
chương trình con. Một monitor khởi tạo tối đa một Go transport manager và một
Rust host theo nhu cầu, dùng chung giữa nhiều kết nối/viewer.

Từ v1.2.0, Rust/Go là bắt buộc cả trong source checkout. Không còn fallback
Node cho PTY, metrics, SSH hoặc proxy. `agent-harbor install` tự nhận OS/CPU,
tải binary đúng phiên bản từ GitHub Releases, kiểm tra SHA-256 và phiên bản
executable rồi đặt vào `native-bin/<platform>-<arch>/` trước khi khởi động.
Node vẫn chạy API và điều phối; `node-pty` chỉ còn trong bộ xác thực mật khẩu
macOS cho sudo. Xem [bảng trách nhiệm đầy đủ](release/native-required.md#language-responsibilities).

Python chưa phải runtime của ứng dụng. Giọng nói hiện dùng API nhận dạng của
trình duyệt; xử lý ảnh hiện có không yêu cầu thêm Python worker. Phiên bền vững
hiện vẫn phụ thuộc tmux; Rust PTY chưa thay thế toàn bộ backend phiên trên
Windows native.

Xem thêm [cấu trúc thư mục](project-structure.md) và
[chi tiết native runtime, IPC và giới hạn nền tảng](native-runtimes.md).
