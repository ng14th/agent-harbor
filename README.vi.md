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

<p align="center"><a href="#cài-đặt">Cài đặt</a> · <a href="#agent-harbor-làm-được-gì">Agent Harbor làm được gì?</a> · <a href="#minh-họa">Minh họa</a> · <a href="#highlight-features">Tính năng</a> · <a href="#tệp-phương-tiện-và-nơi-lưu">Tệp phương tiện</a> · <a href="#môi-trường-và-thư-viện">Yêu cầu</a> · <a href="#phiên-bản-và-cập-nhật">Phiên bản và cập nhật</a> · <a href="#cấu-hình">Cấu hình</a> · <a href="#vận-hành-và-tài-liệu">Vận hành</a> · <a href="#giấy-phép">Giấy phép</a></p>

---

## Agent Harbor làm được gì?

Agent Harbor gom terminal và coding agent trên các máy của bạn vào một giao diện. Bạn thao tác trên trình duyệt; lệnh và CLI của agent chạy trên máy thực thi bạn chọn.

- **Mở terminal và kết nối lại.** Mở terminal agent hoặc shell của dự án trên máy chạy dịch vụ hay máy kết nối qua SSH. Khi mở lại trình duyệt, bạn có thể kết nối lại với phiên tmux vẫn đang chạy.
- **Giao việc cho nhóm agent.** Kết hợp Codex, Claude Code và Antigravity trong cùng một nhóm, chọn trưởng nhóm, phân vai cho từng agent và theo dõi việc giao nhiệm vụ cùng tiến độ trong một cuộc hội thoại.
- **Xem kết quả và nhận thông báo.** Xem thay đổi Git, ảnh và bản xem trước trang web ngay trong phiên. Bật thông báo để biết khi terminal, agent hoặc nhóm hoàn tất công việc.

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

## Highlight Features

| Tính năng | Mô tả |
| --- | --- |
| Thêm agent bằng nhiều cách | Thêm agent Codex, Claude và Antigravity bằng đăng nhập tài khoản CLI hoặc lệnh cài đặt tùy chọn; nhập cấu hình cho Codex/Claude, dùng hồ sơ riêng hoặc hồ sơ mặc định có sẵn trên máy chủ. **Sắp hỗ trợ agent local.** |
| Team đa provider | Phối hợp 2–10 agent Codex, Claude và Antigravity, có trưởng nhóm cùng vai trò, model, quyền và skills cho từng thành viên. |
| Điều phối trực tiếp | Theo dõi giao việc và phản hồi trên sơ đồ, tiếp tục hội thoại team bằng yêu cầu bổ sung. |
| Tiến độ theo phiên | Theo dõi nhiệm vụ và nghiệm thu của trưởng nhóm theo từng yêu cầu. Gửi `/status` trong chat Team để xem tiến độ ngay khi agents vẫn đang làm việc. [Chi tiết](docs/team-session-harness.md) |
| Workspace local và SSH | Chuyển máy thực thi, kết nối lại terminal agent hoặc shell chạy qua tmux sau khi đóng trình duyệt. |
| Tệp phương tiện trong Team và Terminal Agent | Xem ảnh, phát video và audio (kể cả M4A), mở PDF, DOCX, Markdown và mã nguồn ngay trong phiên. Tìm kiếm, lọc theo định dạng, tải xuống hoặc chọn nhiều tệp để phản hồi cho agent. <a name="tệp-phương-tiện-và-nơi-lưu"></a><details><summary>Tệp phương tiện và nơi lưu</summary><p>Trong phiên Terminal Agent hoặc Team, mở <strong>Công cụ phiên → Tệp phương tiện</strong>. Ảnh, video và âm thanh có tab riêng; có thể nghe ngay trong phiên. Mã nguồn và tài liệu như Python, JSON nằm trong <strong>Khác</strong>. Bản xem trước mã nguồn chỉ hiển thị văn bản, không chạy tệp.</p><p>Tệp nằm trên <strong>máy chủ Agent Harbor thực thi phiên</strong>, không phải máy đang mở trình duyệt. Với phiên SSH, đó là máy từ xa. Thư mục dữ liệu mặc định là <code>~/.local/share/terminal-monitor</code> của tài khoản chạy dịch vụ. Nếu đã cấu hình <code>DATA_DIR</code>, dùng đường dẫn đã cấu hình.</p><table><thead><tr><th>Nguồn tệp</th><th>Vị trí bên trong thư mục dữ liệu</th></tr></thead><tbody><tr><td>Ảnh dán (paste) hoặc tải lên phiên</td><td><code>images/&lt;mã-tệp&gt;.&lt;đuôi&gt;</code></td></tr><tr><td>Tệp khác tải lên phiên</td><td><code>images/&lt;mã-tệp&gt;/&lt;tên-gốc&gt;</code></td></tr><tr><td>Tệp kết quả mới agent lưu vào thư mục của phiên</td><td><code>session-media/&lt;mã-phiên&gt;/output/&lt;đường-dẫn-tương-đối&gt;</code></td></tr><tr><td>Bản sao do Agent Harbor lưu của tệp được phiên nhắc đến trong project</td><td><code>session-media/&lt;mã-phiên&gt;/artifacts/&lt;đường-dẫn-tương-đối&gt;</code></td></tr></tbody></table><p>Tệp tải lên được gắn với đúng phiên qua thông tin lưu kèm. Agent Harbor hướng agent lưu tệp kết quả mới vào thư mục của phiên và giữ nguyên tên, cấu trúc thư mục. Các thay đổi mã nguồn vẫn ở project; app không sao chép tệp workspace không liên quan.</p><p><strong>Tạm dừng hoặc lưu trữ:</strong> tệp vẫn được giữ. Trong phiên đã lưu trữ, <strong>Tệp phương tiện</strong> ở chế độ chỉ đọc, cho xem hoặc tải xuống nếu định dạng hỗ trợ. <strong>Xóa phiên:</strong> Agent Harbor xóa các tệp và bản sao do phiên quản lý. Tệp gốc trong project và bản đã tải về máy bạn không bị xóa. Hãy tải xuống tệp cần giữ trước khi xóa phiên.</p></details> |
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

Bản hiện tại: [v1.2.2](https://github.com/ng14th/agent-harbor/releases/tag/v1.2.2) · [Ghi chú phát hành](docs/release/v1.2.2.md)

Chạy `agent-harbor update` từ checkout sạch có nhánh theo dõi. Lệnh cài native runtime đúng phiên bản, build và khởi động lại dịch vụ mặc định, giữ nguyên cổng và dữ liệu. App kiểm tra bản mới nhưng không tự cài hay tải lại.

## Cấu hình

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

Agent Harbor được phát hành theo [giấy phép MIT](LICENSE). [Thông báo giấy phép của tài nguyên bên thứ ba](src/assets/ai/LICENSE) vẫn áp dụng.
