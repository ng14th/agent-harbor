<p align="center"><img src="public/icons/agent-harbor-192.png" width="120" height="120" alt="Agent Harbor logo"></p>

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

<p align="center"><a href="#cài-đặt">Cài đặt</a> · <a href="#agent-harbor-làm-được-gì">Agent Harbor làm được gì?</a> · <a href="#minh-họa">Minh họa</a> · <a href="#highlight-features">Tính năng</a> · <a href="#môi-trường-và-thư-viện">Yêu cầu</a> · <a href="#phiên-bản-và-cập-nhật">Phiên bản và cập nhật</a> · <a href="#cấu-hình">Cấu hình</a> · <a href="#vận-hành-và-tài-liệu">Vận hành</a> · <a href="#giấy-phép">Giấy phép</a></p>

---

## Agent Harbor làm được gì?

Agent Harbor gom terminal và coding agent trên các máy của bạn vào một giao diện. Bạn thao tác trên trình duyệt; lệnh và CLI của agent chạy trên máy thực thi bạn chọn.

- **Mở terminal và kết nối lại.** Mở terminal agent hoặc shell của dự án trên máy chạy dịch vụ hay máy kết nối qua SSH. Khi mở lại trình duyệt, bạn có thể kết nối lại với phiên tmux vẫn đang chạy.
- **Giao việc cho nhóm agent.** Kết hợp Codex, Claude Code và Antigravity trong cùng một nhóm, chọn trưởng nhóm, phân vai cho từng agent và theo dõi việc giao nhiệm vụ cùng tiến độ trong một cuộc hội thoại.
- **Xem kết quả và nhận thông báo.** Xem thay đổi Git, ảnh và bản xem trước trang web ngay trong phiên. Bật thông báo để biết khi terminal, agent hoặc nhóm hoàn tất công việc.

## Minh họa

**Terminal · demo 25 giây (tiếng Anh):** kết nối máy, thêm hồ sơ, tạo đủ bốn loại terminal, chạy lệnh và quản lý phiên. [Hướng dẫn kết nối](docs/user-guide.vi.md#vi-servers).

![Terminal Agent, Shell của project và chuyển qua lại giữa các phiên](docs/demos/en/agent-terminal-dark.gif)

**Team · demo 25 giây (tiếng Anh):** cấu hình skills và vai trò, chọn trưởng nhóm, theo dõi từ yêu cầu đến kết quả rồi mở Thông tin agent, usage, luồng và raw prompt.

![Bắt đầu team agent, theo dõi điều phối và đọc kết quả](docs/demos/en/agent-team-dark.gif)

## Highlight Features

| Tính năng | Mô tả |
| --- | --- |
| Thêm agent bằng nhiều cách | Thêm agent Codex, Claude và Antigravity bằng đăng nhập tài khoản CLI hoặc lệnh cài đặt tùy chọn; nhập cấu hình cho Codex/Claude, dùng hồ sơ riêng hoặc hồ sơ mặc định có sẵn trên máy chủ. **Sắp hỗ trợ agent local.** |
| Team đa provider | Phối hợp 2–10 agent Codex, Claude và Antigravity, có trưởng nhóm cùng vai trò, model, quyền và skills cho từng thành viên. |
| Điều phối trực tiếp | Theo dõi giao việc và phản hồi trên sơ đồ, tiếp tục hội thoại team bằng yêu cầu bổ sung. |
| Tiến độ theo phiên | Theo dõi nhiệm vụ và nghiệm thu của trưởng nhóm theo từng yêu cầu. Gửi `/status` trong chat Team để xem tiến độ ngay khi agents vẫn đang làm việc. [Chi tiết](docs/team-session-harness.md) |
| Workspace local và SSH | Chuyển máy thực thi, kết nối lại terminal agent hoặc shell chạy qua tmux sau khi đóng trình duyệt. |
| Review ngay trong phiên | Xem thay đổi Git, ảnh kết quả và preview web local/SSH trong lúc làm việc. |

Giao diện hỗ trợ tiếng Anh và tiếng Việt, mặc định tiếng Anh. [Xem cách dùng, ảnh minh họa, usage và nhập giọng nói trong hướng dẫn đầy đủ](docs/user-guide.vi.md)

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

```sh
git clone https://github.com/ng14th/agent-harbor.git
cd agent-harbor
npm ci
npm link
agent-harbor install
agent-harbor status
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

Bản hiện tại là [v1.2.1](https://github.com/ng14th/agent-harbor/releases/tag/v1.2.1). [Ghi chú phát hành](docs/release/v1.2.1.md).

Bắt đầu từ **1.0.0**, app dùng dạng `MAJOR.MINOR.PATCH`. Phiên bản trong
`package.json` được dùng chung cho máy chủ, bản build trình duyệt và lệnh
`agent-harbor --version`.

App đang mở và đăng nhập kiểm tra mỗi phút và khi quay lại cửa sổ. Nếu máy chủ
đã lên bản mới, banner có nút **Tải lại app**. Nếu máy chủ cũ hơn phiên bản trên
nhánh `main` chính thức, banner hiển thị lệnh cập nhật; máy chủ lưu kết quả kiểm
tra GitHub trong 5 phút. Người đã bật chuông và cấp quyền còn nhận thông báo hệ
thống một lần cho mỗi phiên bản. App không tự tải lại hoặc tự chạy lệnh cập nhật.

`agent-harbor update` yêu cầu checkout Git sạch và nhánh có upstream. Lệnh chạy
`git pull --ff-only`, `npm ci`, tải/kiểm tra native đúng phiên bản, `npm run build`, rồi restart dịch vụ mặc định đã
cài, giữ nguyên cổng và dữ liệu. Triển khai riêng hoặc chạy thủ công cần tự
restart tiến trình sau khi build. Với Docker, chạy
`git pull --ff-only && docker compose up -d --build` tại checkout trên máy host.
Bản đóng gói được thay bằng bản mới theo cách phân phối tương ứng.

Với bản cũ chưa có lệnh update, chạy một lần `git pull --ff-only`, `npm ci` và
`npm run build`, rồi restart dịch vụ đang dùng. Trình duyệt mở từ trước 1.0.0
cần tải lại một lần để nhận bộ kiểm tra phiên bản. Khi phát hành, tăng bằng
`npm version patch --no-git-tag-version` (hoặc `minor`/`major`), kiểm tra, commit
và push; mỗi bản phát hành có tag `vX.Y.Z`.

## Cấu hình

| Thành phần | Thiết lập |
| --- | --- |
| Máy SSH | Chuẩn bị dependency, clone repo và chạy `npm ci` và `npm run install:native` trên máy đích. Thử `ssh user@host` từ máy chạy dịch vụ và xác minh fingerprint. Trong **Máy chủ → Thêm máy SSH**, điền host/alias, user/port, xác thực, proxy và đường dẫn checkout. Key và `known_hosts` thuộc user chạy dịch vụ. Worker chạy qua SSH stdio; không cần dịch vụ web riêng hay mở cổng web trên máy đích. |
| Hồ sơ agent | **Tài khoản agents → Thêm tài khoản** hỗ trợ hồ sơ riêng, đăng nhập CLI, nhập cấu hình, lệnh cài hoặc hồ sơ mặc định trên máy. Codex nhập `config.toml`, `auth.json` và model catalog; Claude nhập `settings.json`. Antigravity chưa có tùy chọn nhập JSON ở đây. Đăng nhập web và CLI là hai bước riêng. |
| Skills và tài nguyên chung | Áp dụng nhiều thư mục skills chung hoặc mở **Danh sách skills** dưới từng agent để chọn riêng. Bấm **Bỏ** cạnh thư mục đã áp dụng để gỡ khỏi team ngay, không đổi skills riêng. Chọn nguồn tài nguyên provider (`.codex`, `.claude`, `.gemini`). Tài nguyên chung không chia sẻ xác thực. |
| Team | Chọn 2–10 hồ sơ đã xác thực và folder team trống. Cấu hình vai trò trong `agent.md`, model, effort, quyền, skills và trưởng nhóm cho mỗi phiên. Codex/Claude nhận bản sao riêng. Tất cả tài khoản agent có phần chọn model/effort. Antigravity dùng đăng nhập gốc, đồng bộ model/effort giữa Tài khoản và Team, chỉ thuộc một team cho đến khi được gỡ. |
| Quyền | Mặc định giữ chính sách CLI; Full access mở rộng quyền công cụ; Ask leader chuyển phê duyệt cho trưởng nhóm. Terminal Codex/Claude mới dùng Full access; Antigravity yêu cầu Auto mode với terminal sandbox, dùng Default mode nếu không hỗ trợ. |
| Thay đổi phiên | Thay đổi thư viện/model/skills áp dụng cho phiên mới; dùng **Cấu hình phiên** để sửa các mục được hỗ trợ trong phiên có sẵn. |
| Dữ liệu | Mặc định: `~/.local/share/terminal-monitor/`; bản chạy thủ công có thể đổi bằng `DATA_DIR`. Hồ sơ cá nhân/team dùng folder đã chọn; hồ sơ mặc định ở `~/.codex`, `~/.claude`, `~/.gemini`. Project nằm trên máy thực thi. |
| Mạng | Dịch vụ đã cài chỉ lắng nghe loopback. Cấu hình VPN, domain, TLS và dịch vụ riêng của từng máy cần đặt ngoài repo. [Cấu hình truy cập mạng](docs/network-access.md) |

[Thiết lập SSH chi tiết](docs/user-guide.vi.md#vi-servers) · [Cấu hình hồ sơ](docs/user-guide.vi.md#vi-agents) · [Cấu hình team](docs/user-guide.vi.md#vi-teams)

## Vận hành và tài liệu

```sh
agent-harbor status
agent-harbor stop
agent-harbor start
agent-harbor restart
agent-harbor uninstall
```

Gỡ cài đặt dừng và xóa dịch vụ web, đồng thời xóa vĩnh viễn `~/.local/share/terminal-monitor/`, gồm ảnh, message, database và hồ sơ nằm bên trong. Project và hồ sơ ngoài thư mục này được giữ. Các phiên tmux không bị dừng; socket được chuyển sang thư mục riêng bên cạnh và lệnh in đường dẫn để attach thủ công bằng `tmux -S <path> attach`. Cài lại không khôi phục danh sách phiên trên web. Agent đang chạy phụ thuộc file đã xóa có thể lỗi hoặc tạo lại dữ liệu. Đóng trình duyệt hoặc restart dịch vụ web vẫn giữ tiến trình tmux; khởi động lại máy không giữ tiến trình sống. Gỡ thành viên do team tạo có thể xóa vĩnh viễn folder clone; xem [hướng dẫn team](docs/user-guide.vi.md#vi-teams).

Log: macOS `~/.local/share/terminal-monitor/service.log` và `service-error.log`; Linux `journalctl --user -u agent-harbor -f`. Không commit thông tin xác thực hoặc dữ liệu chạy. `docker compose down -v` xóa volume Docker.

[Hướng dẫn đầy đủ và xử lý lỗi](docs/user-guide.vi.md) · [Cấu trúc project](docs/project-structure.md) · [Hạ tầng](docs/infrastructure.md) · [API](docs/api.md) · [Kiểm chứng](docs/verification.md)

Kiểm tra cho người phát triển: `npm test`, `npm run build`.

## Giấy phép

Agent Harbor được phát hành theo [giấy phép MIT](LICENSE). [Thông báo giấy phép của tài nguyên bên thứ ba](src/assets/ai/LICENSE) vẫn áp dụng.
