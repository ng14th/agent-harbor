<p align="center"><img src="common/public/icons/agent-harbor-192.png" width="120" height="120" alt="Agent Harbor logo"></p>

<h1 align="center">Agent Harbor</h1>

<p align="center"><strong>Không gian làm việc tự lưu trữ cho coding agent, phiên shell và nhóm agent, ngay trên trình duyệt.</strong><br>
Chạy Codex, Claude Code và Antigravity trên máy của bạn. Mở terminal, điều phối nhóm và xem kết quả từ máy tính hoặc điện thoại.</p>

<p align="center">
  <a href="https://github.com/ng14th/agent-harbor/actions/workflows/native.yml"><img src="https://github.com/ng14th/agent-harbor/actions/workflows/native.yml/badge.svg?branch=main" alt="Native CI on main"></a>
  <a href="https://github.com/ng14th/agent-harbor/releases/latest"><img src="https://img.shields.io/github/v/release/ng14th/agent-harbor?logo=github" alt="Latest GitHub release"></a>
  <a href="#cài-đặt"><img src="https://img.shields.io/badge/npm-ci-CB3837?logo=npm" alt="Install dependencies with npm ci"></a>
  <a href="#môi-trường-và-thư-viện"><img src="https://img.shields.io/badge/Node.js-22.13%2B-339933?logo=nodedotjs&amp;logoColor=white" alt="Node.js 22.13 or later"></a>
  <a href="docs/native-runtimes.md"><img src="https://img.shields.io/badge/Go-1.24%2B-00ADD8?logo=go&amp;logoColor=white" alt="Go 1.24 or later for native builds"></a>
  <a href="docs/native-runtimes.md"><img src="https://img.shields.io/badge/Rust-1.88%2B-CE422B?logo=rust&amp;logoColor=white" alt="Rust 1.88 or later for native builds"></a>
  <a href="#môi-trường-và-thư-viện"><img src="https://img.shields.io/badge/install-macOS%20%7C%20Linux%20%7C%20WSL-64748B" alt="Service installation on macOS, Linux and WSL"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-green" alt="Giấy phép: MIT"></a>
  <a href="https://github.com/ng14th/agent-harbor/pulls"><img src="https://img.shields.io/github/issues-pr/ng14th/agent-harbor?logo=github" alt="Open pull requests"></a>
  <a href="https://github.com/ng14th/agent-harbor/graphs/contributors"><img src="https://img.shields.io/github/contributors/ng14th/agent-harbor" alt="GitHub contributors"></a>
  <a href="https://github.com/ng14th/agent-harbor/stargazers"><img src="https://img.shields.io/github/stars/ng14th/agent-harbor?logo=github" alt="GitHub stars"></a>
</p>

<p align="center"><a href="README.md">English</a> · <strong>Tiếng Việt</strong> · <a href="docs/user-guide.vi.md">Hướng dẫn đầy đủ</a></p>

<p align="center"><a href="#cài-đặt">Cài đặt</a> · <a href="#agent-harbor-làm-được-gì">Agent Harbor làm được gì?</a> · <a href="#highlight-features">Tính năng</a> · <a href="#minh-họa">Minh họa</a> · <a href="#môi-trường-và-thư-viện">Yêu cầu</a> · <a href="#phiên-bản-và-cập-nhật">Phiên bản và cập nhật</a> · <a href="#cấu-hình">Cấu hình</a> · <a href="#vận-hành-và-tài-liệu">Vận hành</a> · <a href="#giấy-phép">Giấy phép</a></p>

---

## Agent Harbor làm được gì?

Agent Harbor gom terminal và coding agent trên các máy của bạn vào một giao diện. Bạn thao tác trên trình duyệt; lệnh và CLI của agent chạy trên máy thực thi bạn chọn.

- **Mở terminal và kết nối lại.** Mở terminal agent hoặc shell của dự án trên máy chạy dịch vụ hay máy kết nối qua SSH. Khi mở lại trình duyệt, bạn có thể kết nối lại với phiên tmux vẫn đang chạy.
- **Giao việc cho nhóm agent.** Kết hợp Codex, Claude Code và Antigravity trong cùng một nhóm, chọn trưởng nhóm, phân vai cho từng agent và theo dõi việc giao nhiệm vụ cùng tiến độ trong một cuộc hội thoại.
- **Xem kết quả và nhận thông báo.** Xem thay đổi Git, ảnh và bản xem trước trang web ngay trong phiên. Bật thông báo để biết khi terminal, agent hoặc nhóm hoàn tất công việc.

## Highlight Features

| Tính năng | Mô tả |
| --- | --- |
| Thêm agent bằng nhiều cách | Thêm agent Codex, Claude và Antigravity bằng đăng nhập tài khoản CLI hoặc lệnh cài đặt tùy chọn; nhập cấu hình cho Codex/Claude, dùng hồ sơ riêng hoặc hồ sơ mặc định có sẵn trên máy chủ. **Sắp hỗ trợ agent local.** |
| Team đa provider | Phối hợp 2–10 agent Codex, Claude và Antigravity, có trưởng nhóm cùng vai trò, model, quyền và skills cho từng thành viên. |
| Workspace nhân viên | Giao diện task và media riêng, tối ưu mobile; Admin quản lý tài khoản, quyền Team và phạm vi task. [Cấu hình và giới hạn bảo mật](docs/employee-workspace.md) |
| Điều phối trực tiếp | Theo dõi giao việc và phản hồi trên sơ đồ, tiếp tục hội thoại team bằng yêu cầu bổ sung. |
| Tiến độ theo phiên | Theo dõi nhiệm vụ và nghiệm thu của trưởng nhóm theo từng yêu cầu. Gửi `/status` trong chat Team để xem tiến độ ngay khi agents vẫn đang làm việc. [Chi tiết](docs/team-session-harness.md) |
| Workspace local và SSH | Chuyển máy thực thi, kết nối lại terminal agent hoặc shell chạy qua tmux sau khi đóng trình duyệt. |
| Tệp phương tiện trong Team và Terminal Agent | Xem ảnh, phát video và audio (kể cả M4A), mở PDF, DOCX, Markdown và mã nguồn ngay trong phiên. Tìm kiếm, lọc theo định dạng hoặc người tạo, sắp xếp, tải xuống hoặc chọn nhiều tệp để phản hồi cho agent. [Vị trí lưu và cách xóa](docs/session-media.md#tệp-phương-tiện-và-nơi-lưu) |

Giao diện hỗ trợ tiếng Anh và tiếng Việt, mặc định tiếng Anh. [Xem cách dùng, ảnh minh họa, usage và nhập giọng nói trong hướng dẫn đầy đủ](docs/user-guide.vi.md)

## Minh họa

### Terminal

Kết nối máy chủ, thêm hồ sơ agent và mở Codex, Claude, Antigravity hoặc Shell của project. [Hướng dẫn kết nối](docs/user-guide.vi.md#vi-servers).

![Mở và chuyển giữa các terminal agent và Shell](docs/demos/en/agent-terminal-dark.gif)

### Team

Cấu hình vai trò và skills, chọn trưởng nhóm, rồi theo dõi yêu cầu từ lúc phân công đến khi có kết quả.

![Theo dõi yêu cầu từ khâu tạo Team đến kết quả](docs/demos/en/agent-team-dark.gif)

### Media

Mở Tệp phương tiện từ cuộc trò chuyện, duyệt ảnh, video, audio và tài liệu, rồi xem trước hoặc tải tệp xuống.

![Duyệt, xem trước và tải tệp trong phiên](docs/demos/en/session-media.gif)

## Môi trường và thư viện

Cài **Git, Node.js ≥22.13, npm và tmux** trên máy chạy dịch vụ và từng máy SSH thực thi. Cài và đăng nhập CLI AI cần dùng trên chính máy thực thi. Máy SSH cần có SSH server.

| Môi trường | Thiết lập |
| --- | --- |
| macOS | `brew install tmux`; bộ cài dùng LaunchAgent của người dùng. Nếu dependency native cần compiler, chạy `xcode-select --install` rồi thử lại `npm ci`. |
| Ubuntu / Debian | `sudo apt update` rồi `sudo apt install -y git tmux` |
| Fedora | `sudo dnf install git tmux` |
| Windows | Chạy `wsl --install -d Ubuntu` trong PowerShell quyền Administrator, sau đó cài dependency và chạy repo **bên trong Ubuntu/WSL**. |
| Dịch vụ Linux | Cần `systemctl --user`. Để chạy sau khi đăng xuất, quản trị viên có thể bật linger bằng `sudo loginctl enable-linger "$USER"`. |

Kiểm tra môi trường:

```sh
git --version
node --version
npm --version
tmux -V
```

Cài provider cần dùng, sau đó xác thực hồ sơ CLI:

```sh
# Codex
npm install -g @openai/codex
# Claude Code
curl -fsSL https://claude.ai/install.sh | bash
# Antigravity
curl -fsSL https://antigravity.google/cli/install.sh | bash
```

Tài liệu provider: [Codex](https://github.com/openai/codex), [Claude Code](https://code.claude.com/docs/en/setup), [Antigravity](https://antigravity.google/docs/getting-started/). Hướng dẫn cài bổ sung: [tmux](https://github.com/tmux/tmux/wiki/Installing), [Homebrew](https://brew.sh/), [WSL](https://learn.microsoft.com/windows/wsl/install).

**Thư viện ứng dụng:** Express, `ws`, xterm.js + addon-fit, `node-pty`, Marked, DOMPurify và smol-toml; Vite build giao diện. `npm ci` cài phiên bản được khóa trong [package-lock.json](package-lock.json); xem khoảng phiên bản tại [package.json](package.json). Build native từ source cần **Go ≥1.24, Rust ≥1.88** và linker/SDK của nền tảng đích; xem [thiết lập native runtime](docs/native-runtimes.md).

## Cài đặt

### Cài nhanh (macOS và Linux/WSL)

Cài sẵn Git, Node.js 22.13+, npm và tmux, rồi chạy:

```sh
installer="$(mktemp)" && curl -fsSLo "$installer" https://raw.githubusercontent.com/ng14th/agent-harbor/main/install.sh && bash "$installer" && export PATH="$HOME/.local/bin:$PATH"
```

Khi muốn mở ứng dụng, chạy:

```sh
agent-harbor start 4333
```

Script tải mã nguồn chính thức vào `~/.local/share/agent-harbor/checkout`, build app và chuẩn bị dịch vụ nhưng không tự khởi động. Sau khi chạy lệnh start, mở **http://localhost:4333**. Nếu terminal mới không tìm thấy lệnh, thêm `~/.local/bin` vào PATH. Với bản đã cài, dùng `agent-harbor update` thay vì chạy lại script. Nếu script dừng sau khi đã tải mã nguồn, chạy `node ~/.local/share/agent-harbor/checkout/bin/agent-harbor.js install --no-start` rồi tạo liên kết lệnh trong `~/.local/bin`.

### Cài thủ công

```sh
git clone https://github.com/ng14th/agent-harbor.git
cd agent-harbor
npm ci
npm link
agent-harbor install
```

Bộ cài tự nhận OS/CPU, tải native binary đúng phiên bản từ GitHub Releases, kiểm tra SHA-256 và phiên bản executable, đặt vào `native-bin/<platform>-<arch>/`, build giao diện và chạy dịch vụ người dùng tại **<http://localhost:4310>** (`127.0.0.1:4310`). Nếu thư mục bin npm chưa nằm trong `PATH`, dùng `node bin/agent-harbor.js install`. `npm run service:install` vẫn là alias.

Sau khi cài, dùng `start [port]` để chọn cổng localhost khác:

```sh
agent-harbor start 4333   # Chạy hoặc khởi động lại tại http://localhost:4333
agent-harbor stop
agent-harbor start        # Dùng lại cổng đã lưu: 4333
agent-harbor restart      # Dùng lại cổng đã lưu: 4333
```

Cổng phải là số nguyên từ 1 đến 65535. Khi truyền cổng, lệnh lưu cả cổng dịch vụ
và địa chỉ truy cập; dịch vụ đang chạy sẽ được khởi động lại trên cổng mới.
Không truyền cổng thì `start` giữ cấu hình hiện có. Chạy lại `install` sẽ đưa
dịch vụ về cổng 4310. Hỗ trợ macOS và Linux/WSL; Linux/WSL cần
`systemctl --user` hoạt động. Nếu cần, dùng `node bin/agent-harbor.js start 4333`
thay cho lệnh đã link.

Lần đầu mở, tạo tài khoản quản trị (username 3–64 ký tự, mật khẩu 12–256 ký tự), rồi chọn **Máy chủ → Thêm máy hiện tại**. Hồ sơ CLI và project có sẵn thuộc người dùng chạy dịch vụ.

Cập nhật từ checkout:

```sh
agent-harbor --version
agent-harbor update
```

Để phát triển, chạy `npm ci`, `npm run install:native` (hoặc `npm run build:native` khi có Go/Rust), rồi `npm run dev`. Để chạy một lần từ bản build, chuẩn bị native binary trước, sau đó dùng `npm run build` và `npm start`. Native runtime là bắt buộc, không còn fallback Node. [Bảng trách nhiệm từng ngôn ngữ](docs/release/native-required.md#language-responsibilities). Docker tùy chọn: `docker compose up -d --build`; dừng dịch vụ đang chiếm cổng 4310 trước. Docker có volume, hồ sơ CLI và workspace riêng.

## Phiên bản và cập nhật

Bản hiện tại: [v1.4.0](https://github.com/ng14th/agent-harbor/releases/tag/v1.4.0) · [Ghi chú phát hành](docs/release/v1.4.0.md)

Chạy `agent-harbor update` từ checkout sạch có nhánh theo dõi. Lệnh fast-forward Git, cài native runtime đúng phiên bản, build app và **tự khởi động lại dịch vụ đang chạy** thuộc checkout đó trên macOS (launchd) hoặc Linux (systemd user). Hỗ trợ tên service tùy chỉnh khi thư mục làm việc và lệnh chạy Node trực tiếp xác định đúng checkout. Giữ nguyên cấu hình dịch vụ, cổng và dữ liệu. Nếu dịch vụ đang dừng, lệnh update không tự bật lại; nếu không tìm thấy dịch vụ khớp, hãy đăng ký service hoặc tự khởi động lại tiến trình chạy thủ công. Lệnh `agent-harbor restart` cũng nhận diện được dịch vụ tùy chỉnh phù hợp. Build lỗi thì không restart. Nếu đã bật Full access + sudo, xác thực lại một lần trong Thông tin máy chủ sau khi restart dịch vụ; tạm dừng và tiếp tục từng phiên không cần mật khẩu riêng. App kiểm tra bản mới nhưng chỉ cài khi bạn chạy lệnh update. Nếu updater cũ vẫn báo restart thủ công trong lần nâng cấp đầu tiên, chạy lại lệnh để dùng updater vừa được cập nhật.

## Cấu hình

- **Persistence:** SQLite vẫn là mặc định. Xem [kiến trúc migrations, repositories, provider](docs/persistence.md). PostgreSQL/MySQL là adapter tương lai, chưa hỗ trợ chọn để chạy thực tế.

- **Máy chủ:** thêm máy hiện tại hoặc [máy qua SSH](docs/user-guide.vi.md#vi-servers).
- **Agent và Team:** thiết lập [hồ sơ](docs/user-guide.vi.md#vi-agents), [vai trò và skills của Team](docs/user-guide.vi.md#vi-teams), và [subagents](docs/terminal-subagents.md).
- **Dữ liệu và mạng:** mặc định lưu tại `~/.local/share/terminal-monitor/` (bản chạy thủ công dùng được `DATA_DIR`). Dịch vụ cài sẵn chỉ lắng nghe trên localhost. Xem [cấu hình mạng](docs/network-access.md).

## Vận hành và tài liệu

```sh
agent-harbor status    # Kiểm tra trạng thái dịch vụ
agent-harbor start     # Khởi động dịch vụ
agent-harbor stop      # Dừng dịch vụ web
agent-harbor restart   # Khởi động lại trên cổng đã lưu
```

Restart dịch vụ web giữ phiên tmux đang chạy; khởi động lại máy thì không.

**Sao lưu trước khi gỡ.** Lệnh dưới đây xóa vĩnh viễn thư mục dữ liệu app. Project và hồ sơ nằm ngoài thư mục đó vẫn được giữ.

```sh
agent-harbor uninstall
```

[Hướng dẫn và xử lý lỗi](docs/user-guide.vi.md) · [Hạ tầng](docs/infrastructure.md) · [API](docs/api.md) · [Kiểm chứng](docs/verification.md)

## Giấy phép

Agent Harbor được phát hành theo [giấy phép MIT](LICENSE). [Thông báo giấy phép của tài nguyên bên thứ ba](common/assets/ai/LICENSE) vẫn áp dụng.
