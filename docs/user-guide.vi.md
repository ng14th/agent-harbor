# Agent Harbor — Hướng dẫn sử dụng

**Không gian làm việc trên trình duyệt cho coding agent, shell và các nhóm agent.**

[English](user-guide.en.md) · **Tiếng Việt**

![Agent Harbor — hội thoại team minh họa](screenshots/vi/18-team-conversation.jpg)

> **Về ảnh minh họa:** Ảnh được chụp từ ứng dụng với dữ liệu demo riêng. Phản hồi agent, trạng thái tài khoản, model và quota là dữ liệu mô phỏng để minh họa; không gọi dịch vụ AI thật. Ảnh trong hướng dẫn này dùng giao diện và nội dung demo tiếng Việt. Đường dẫn và cổng trong ảnh thuộc môi trường demo. Ứng dụng hiện hỗ trợ cả tiếng Anh và tiếng Việt, mặc định là tiếng Anh. Địa chỉ khởi động thông thường là **<http://localhost:4310>**.

![Đã chọn Tiếng Việt trên màn hình đăng nhập](screenshots/vi/27-language-vietnamese.jpg)

<a id="vi"></a>

## Hướng dẫn sử dụng

- [Yêu cầu môi trường](#vi-requirements)
- [Clone và chạy](#vi-start)
- [Thêm máy](#vi-servers)
- [Thêm agent](#vi-agents)
- [Agent và shell](#vi-sessions)
- [Tạo team](#vi-teams)
- [Làm việc với team](#vi-team-work)
- [Usage](#vi-usage)
- [Vận hành và dữ liệu](#vi-operations)

### Agent Harbor làm được gì?

| Tính năng | Cách dùng nhanh | Ảnh minh họa |
| --- | --- | --- |
| Quản lý nhiều máy | Thêm máy hiện tại hoặc máy SSH, chuyển máy trên thanh trên cùng | [Chọn máy](screenshots/vi/03-server-menu.jpg) |
| Quản lý hồ sơ agent | Thêm hồ sơ Codex, Claude hoặc Antigravity; dùng riêng hoặc dùng hồ sơ CLI mặc định | [Tài khoản](screenshots/vi/08-agent-accounts.jpg) |
| Terminal agent | Chọn agent, tài khoản và thư mục project để mở phiên | [Phiên agent](screenshots/vi/13-agent-session.jpg) |
| Shell | Mở shell trên máy đang chọn để chạy lệnh trong project | [Phiên shell](screenshots/vi/12-shell-session.jpg) |
| Team nhiều agent | Tạo team 2–10 thành viên, giao vai trò và chọn trưởng nhóm cho từng phiên | [Tạo team](screenshots/vi/14-create-team.jpg) |
| Hội thoại team | Giao nhiệm vụ, xem kết quả Markdown và gửi yêu cầu tiếp theo | [Hội thoại](screenshots/vi/18-team-conversation.jpg) |
| Sơ đồ điều phối | Xem trưởng nhóm giao việc, các thành viên phản hồi và trạng thái kết nối | [Luồng agent](screenshots/vi/19-team-flow.jpg) |
| Cấu hình team | Sửa vai trò, model, effort, quyền, skills và nguồn tài nguyên dùng chung | [Cấu hình](screenshots/vi/15-team-settings.jpg) |
| Usage | Xem quota/token theo tài khoản nguồn; hiển thị nguồn và thời điểm đo | [Usage](screenshots/vi/20-team-usage.jpg) |

<a id="vi-requirements"></a>

### 1. Thư viện và môi trường cần cài

Cài **Git**, **Node.js ≥22.13**, **npm** và **tmux** trên máy sẽ chạy agent. Trên macOS, bộ cài tạo LaunchAgent của người dùng; trên Linux, bộ cài tạo dịch vụ systemd của người dùng. Kiểm tra:

```sh
git --version
node --version
npm --version
tmux -V
```

Cài tmux theo lệnh bên dưới. Trên Linux cần dùng được `systemctl --user` trong phiên đăng nhập. Nếu muốn dịch vụ tiếp tục chạy sau khi đăng xuất, quản trị viên có thể bật linger bằng `sudo loginctl enable-linger "$USER"` ([tài liệu systemd](https://www.freedesktop.org/software/systemd/man/latest/loginctl.html)).

| Thành phần | Dịch vụ trên máy gốc | Máy SSH thực thi |
| --- | --- | --- |
| Node.js / npm | Bắt buộc trên máy này | Bắt buộc trên máy đích |
| tmux | Cần để chạy terminal/agent | Cần trên từng máy đích |
| CLI Codex / Claude / Antigravity | Cài và đăng nhập trên máy này | Cài và đăng nhập trên máy đích |
| Công cụ biên dịch native | Có thể cần cho `node-pty` khi chạy `npm ci` | Tương tự trên máy đích |

Dịch vụ, terminal cục bộ, hồ sơ agent, skills và project đều dùng chính máy này và home directory của người dùng đang cài. Docker là cách triển khai riêng tùy chọn; nó không tự dùng hồ sơ CLI hay project của máy gốc.

Cài tmux trên máy hiện tại và mọi máy SSH sẽ chạy agent.

**macOS — cài tmux bằng Homebrew:**

```sh
brew install tmux
tmux -V
```

Nếu chưa có Homebrew, xem [brew.sh](https://brew.sh/). Nếu build dependency native báo thiếu compiler, chạy `xcode-select --install`, hoàn tất cài đặt rồi thử lại `npm ci`.

![Chọn macOS và xem lệnh cài tmux](screenshots/vi/04-local-macos.jpg)

**Linux — chọn lệnh đúng với bản phân phối:**

```sh
# Ubuntu / Debian
sudo apt update
sudo apt install -y git tmux

# Fedora
sudo dnf install git tmux

tmux -V
```

![Hướng dẫn tmux cho Ubuntu, Debian và Fedora](screenshots/vi/06-linux-tmux.jpg)

**Windows — dùng Ubuntu trong WSL:**

1. Mở PowerShell với quyền Administrator, chạy lệnh dưới đây.
2. Khởi động lại nếu được yêu cầu, mở Ubuntu và hoàn tất tạo tài khoản Linux.
3. Cài Git, Node/npm và tmux **bên trong Ubuntu**; clone và chạy repo trong môi trường đó.

```powershell
wsl --install -d Ubuntu
```

```sh
# Chạy trong Ubuntu / WSL
sudo apt update
sudo apt install -y git tmux
node --version
npm --version
tmux -V
```

Xem [hướng dẫn WSL của Microsoft](https://learn.microsoft.com/windows/wsl/install). Đây là luồng Linux qua WSL, không phải hỗ trợ tmux trực tiếp trong PowerShell/cmd.

![Hướng dẫn Windows qua WSL](screenshots/vi/05-windows-wsl.jpg)

**Chọn thư mục:** dùng bộ duyệt thư mục ngay trong web trên mọi thiết bị, kể cả Windows truy cập máy Mac. Đường dẫn thuộc máy thực thi đang chọn.

**Cài CLI AI cần dùng trên máy gốc.** Agent Harbor thấy các bản cài và hồ sơ CLI hiện có của tài khoản này:

```sh
# Codex
npm install -g @openai/codex

# Antigravity
curl -fsSL https://antigravity.google/cli/install.sh | bash

# Bộ cài native Claude Code
curl -fsSL https://claude.ai/install.sh | bash
```

Bạn cũng có thể dùng **Tài khoản agents → Thêm tài khoản → CLI · cài bằng lệnh** cho hồ sơ riêng. Với máy SSH, cài CLI trên chính máy đó.

Đối chiếu tài liệu của [Codex](https://github.com/openai/codex), [Claude Code](https://code.claude.com/docs/en/setup) và [Antigravity CLI](https://antigravity.google/docs/getting-started/). Cài CLI không đồng nghĩa đã đăng nhập. Hoàn tất xác thực cho hồ sơ sẽ sử dụng trước khi giao việc. Hướng dẫn cài tmux đầy đủ: [tmux Installing](https://github.com/tmux/tmux/wiki/Installing).

<a id="vi-start"></a>

### 2. Clone repo và cài dịch vụ tại localhost:4310

```sh
git clone https://github.com/ng14th/agent-harbor.git
cd agent-harbor
npm ci
npm link
agent-harbor install
agent-harbor status
```

Lệnh `install` build giao diện, tạo dịch vụ người dùng và chạy tại **127.0.0.1:4310**. `npm link` đưa lệnh `agent-harbor` từ checkout vào PATH; nếu thư mục bin npm chưa nằm trong PATH, dùng `node bin/agent-harbor.js install`.

Mở **<http://localhost:4310>** trên máy chạy ứng dụng. Lần đầu, tạo tài khoản quản trị với username 3–64 ký tự và mật khẩu 12–256 ký tự.

![Tạo tài khoản quản trị lần đầu](screenshots/vi/01-first-run.jpg)

Bản cài mới bắt đầu với danh sách máy trống. Sau khi đăng nhập, bấm **Thêm máy chủ** hoặc nút **Máy chủ** trên thanh trên cùng.

![Workspace trước khi thêm máy](screenshots/vi/02-empty-workspace.jpg)

Cập nhật checkout Git:

```sh
agent-harbor --version
agent-harbor update
```

Lệnh update giữ nguyên cổng dịch vụ và dữ liệu app. Triển khai riêng cần tự
restart dịch vụ sau khi build. App đang mở sẽ hiện banner khi trình duyệt hoặc
máy chủ dùng bản cũ; xem [phiên bản và cập nhật](../README.vi.md#phiên-bản-và-cập-nhật)
cho lần nâng cấp đầu từ bản cũ và cách cập nhật Docker/bản đóng gói.
`npm run service:install` vẫn là alias cài đặt. Nếu Docker đang chiếm cổng 4310,
chạy `docker compose stop` trước khi cài dịch vụ native; volume Docker được giữ.

<details>
<summary>Tùy chọn: phát triển không cài dịch vụ</summary>

Chạy:

```sh
npm ci
npm run install:native
npm run dev
```

Native runtime là bắt buộc. Tải bằng `npm run install:native`, hoặc build từ source bằng `npm run build:native` (cần Go/Rust). Để chạy một lần từ bản đã build, chuẩn bị native binary trước, sau đó dùng `npm run build` rồi `npm start`.

</details>

<a id="vi-servers"></a>

### 3. Thêm máy hiện tại hoặc máy mới qua SSH

![Hai lựa chọn thêm máy](screenshots/vi/03-server-menu.jpg)

#### Máy hiện tại

1. Mở **Máy chủ → Thêm máy hiện tại**.
2. Chọn macOS, Windows/WSL hoặc Linux để xem hướng dẫn tmux.
3. Kiểm tra tmux trên máy này bằng `tmux -V`.
4. Bấm **Thêm máy hiện tại**. Kiểm tra máy vừa thêm đã được chọn và hiển thị đã kết nối trên thanh trên cùng.
5. Nếu dùng Codex, Claude hoặc Antigravity, [thêm và đăng nhập tài khoản agent](#vi-agents) trên chính máy đó. Shell không cần tài khoản agent. Sau đó mở **Terminals → +**, chọn loại phiên và thư mục project rồi tạo phiên.

“Máy hiện tại” là máy macOS hoặc Linux đang chạy dịch vụ. Project và hồ sơ CLI có sẵn trong home của tài khoản này được giữ nguyên. Bước đăng ký không tự clone project hay tạo tài khoản AI.

![Lưu ý trước khi thêm máy hiện tại](screenshots/vi/04-local-macos.jpg)

#### Máy SSH

Trên **máy đích**, chuẩn bị Node.js ≥22.13, npm, tmux, CLI AI cần dùng và SSH server. Sau đó:

```sh
git clone https://github.com/ng14th/agent-harbor.git ~/agent-harbor
cd ~/agent-harbor
npm ci
npm run install:native
```

Từ **máy chủ gốc**, kết nối thử và xác minh fingerprint máy đích trước khi chấp nhận vào `~/.ssh/known_hosts`:

```sh
ssh developer@server.example.com
```

Trong **Máy chủ → Thêm máy chủ SSH**, nhập:

| Trường | Ví dụ / ý nghĩa |
| --- | --- |
| Tên máy chủ | `Linux build server` |
| Host / SSH alias | IP, hostname hoặc alias trong `~/.ssh/config` |
| Username / Port | User SSH và port; để trống để dùng SSH config khi phù hợp |
| Xác thực | SSH key/ssh-agent hoặc mật khẩu |
| File private key | Đường dẫn tuyệt đối **trên máy chạy Agent Harbor**, ví dụ file trong `~/.ssh` |
| Proxy | Theo SSH config, SOCKS5, HTTP CONNECT hoặc SSH Jump Host |
| Folder Agent Harbor | Ví dụ `~/agent-harbor`, đúng repo trên máy đích |

![Lưu ý môi trường và thông tin máy SSH](screenshots/vi/07a-ssh-prerequisites.jpg)

![Các trường xác thực, proxy và đường dẫn repo của máy SSH](screenshots/vi/07-ssh-configuration.jpg)

Kết nối SSH bắt đầu từ máy đang chạy Agent Harbor. Key và `known_hosts` cần đọc được bởi tài khoản cài dịch vụ.

Bấm **Lưu cấu hình**, sau đó **Kiểm tra** và chọn máy. Ứng dụng chạy worker bằng SSH stdio; không cần `npm start`, mở cổng web public hay cài dịch vụ web riêng trên máy đích. Tự động cài Node/tmux/clone repo qua SSH hiện chưa được triển khai. Với Windows, SSH phải vào môi trường Linux/WSL.

Mỗi máy giữ riêng tài khoản, team, file và terminal. Chuyển máy không sao chép dữ liệu giữa các máy. **Gỡ máy** bỏ đăng ký và thông tin SSH đã lưu; không xóa workspace hay dừng terminal. Thêm lại máy hiện tại sẽ thấy lại dữ liệu của máy đó.

<a id="vi-agents"></a>

### 4. Thêm tài khoản agent

Sau khi chọn máy, mở **Tài khoản agents**. Các mục **Mặc định trên Mac/máy chủ** đại diện cho hồ sơ CLI có sẵn của hệ điều hành. Chúng được liệt kê tự động; không có nghĩa ứng dụng đã cài agent hoặc đăng ký thuê bao giúp bạn.

![Hồ sơ agent riêng và các bản clone trong team](screenshots/vi/08-agent-accounts.jpg)

1. Bấm **Thêm tài khoản**.
2. Chọn **Codex**, **Claude** hoặc **Antigravity**.
3. Chọn **Cá nhân · folder riêng**, đặt tên dễ nhận biết và chọn/tạo một folder hồ sơ trống.
4. Chọn cách kết nối, lưu hồ sơ và hoàn tất xác thực.

Trong **Rules/skills chung và thư mục**, thêm các thư mục chứa rules, skills hoặc cả hai; mỗi thư mục hiện thành một dòng và có nút Bỏ riêng. Chọn thêm nguồn `.codex`, `.claude` hoặc `.gemini` dùng chung nếu cần. Dùng `SKILL.md` cho skill; dùng các file hướng dẫn như `AGENTS.md`, `CLAUDE.md`, `GEMINI.md`, `RULES.md` hoặc Markdown trong thư mục `rules/` cho rules. Agent sử dụng tài nguyên bên cạnh cấu hình riêng của hồ sơ. Việc chọn thư mục hướng dẫn không cấp thêm quyền chạy lệnh. Có thể chỉnh lại từ thẻ tài khoản. Với hồ sơ còn dùng xác thực Gemini CLI, đăng nhập Antigravity trong hồ sơ đó rồi tạo phiên mới.

| Cách kết nối trong UI | Cách dùng |
| --- | --- |
| CLI · đăng nhập tài khoản | Tạo hồ sơ, lấy lệnh login dành cho hồ sơ đó rồi chạy trên máy thực thi; hoặc dùng nút Đăng nhập khi khả dụng |
| CLI · nhập file cấu hình | Codex: nhập `config.toml`, `auth.json` và/hoặc file model catalog; Claude: nhập `settings.json`. Antigravity hiện không có lựa chọn nhập JSON này |
| CLI · cài bằng lệnh | Dán lệnh cài CLI phù hợp; ứng dụng mở terminal cài đặt trong môi trường hồ sơ riêng để theo dõi kết quả |
| Dùng chung · folder gốc trên máy chủ | Dùng mục mặc định của provider; đăng nhập/đăng xuất có thể ảnh hưởng CLI ngoài Agent Harbor dùng cùng hồ sơ |

![Form thêm hồ sơ agent](screenshots/vi/09-add-agent.jpg)

![Nhập cấu hình CLI vào hồ sơ riêng](screenshots/vi/10-agent-config-import.jpg)

Dùng **Kiểm tra** để cập nhật trạng thái. Đăng nhập của web và đăng nhập CLI là hai thứ riêng biệt. Nếu dùng nhiều tài khoản AI, tạo các hồ sơ cá nhân khác nhau. Tránh sửa/xóa cấu hình khi hồ sơ hoặc clone của nó đang được một phiên sử dụng. Backend còn có các chế độ API trực tiếp; form thêm tài khoản hiện tại tập trung vào ba luồng CLI ở trên, không có mục tạo API trực tiếp riêng trong UI.

<a id="vi-sessions"></a>

### 5. Mở phiên làm việc với agent hoặc shell

#### Phiên agent

1. Mở **Terminals**, bấm nút **+ / Tạo terminal** ở danh sách phiên.
2. Chọn Codex/Claude/Antigravity và tài khoản **agent gốc**.
3. Đặt tên phiên, nhập hoặc chọn thư mục project trên **máy đang chọn**.
4. Bấm **Tạo & mở terminal**, hoàn tất onboarding của CLI nếu có rồi nhập nhiệm vụ.

![Tạo terminal và chọn tài khoản/project](screenshots/vi/11-create-session.jpg)

Ví dụ nhiệm vụ: “Đọc README và app.js, giải thích cấu trúc rồi đề xuất một kiểm thử nhỏ. Chưa sửa file.”

![Làm việc trong một phiên agent — phản hồi demo](screenshots/vi/13-agent-session.jpg)

Mở **··· (Thao tác phiên)** ở đầu Terminal để xem **Thông tin phiên**, **Tạm dừng** hoặc **Tiếp tục phiên**, và **Xóa phiên** khi trạng thái hỗ trợ. Tạm dừng lưu lịch sử rồi dừng CLI và tmux của agent đang rảnh để giải phóng tài nguyên. Nếu agent đang xử lý, hãy hoàn tất hoặc tạm dừng yêu cầu trước. Phiên cũng có thể tự tạm dừng sau 15 phút không hoạt động. Tiếp tục mở lại hội thoại đã lưu; Shell chỉ khôi phục thư mục, không giữ biến trong bộ nhớ. Nút **Công cụ phiên** có icon danh sách riêng.

![Trạng thái, công cụ và thao tác Tiếp tục phiên trong Terminal](screenshots/vi/23-terminal-session-actions.jpg)

Terminal Antigravity CLI mới mở mặc định ở **Auto mode** với terminal sandbox. Antigravity dùng chế độ Default nếu Auto mode không khả dụng. Terminal Codex và Claude mới mở với **Full access**.

Khi terminal đang chờ lệnh, nội dung gõ trong ô nhập được đồng bộ trực tiếp lên terminal. Khi agent đang chạy, yêu cầu tiếp theo được giữ ở ô nhập và gửi vào hàng đợi bằng Enter. Hai nút “Sửa yêu cầu” và “Hủy lệnh” nằm cạnh nhau; trạng thái tạm dừng/đang xử lý có nhãn màu nổi bật. Thanh này tự ẩn khi công việc hoàn tất và không còn yêu cầu chờ.

Ô nhập đồng bộ với terminal: **Enter** gửi, **Shift + Enter** xuống dòng. Dùng **Phím điều khiển** để gửi Esc/Tab/phím mũi tên/Ctrl+C. Bật **Tương tác trực tiếp** khi cần điều khiển giao diện CLI và ô nhập đang trống. Nút thêm ảnh/tệp xuất hiện ở các phiên agent hỗ trợ; xem kết quả và ảnh trong đúng phiên.

**Đính kèm ảnh từ thiết bị đang dùng:** dán ảnh chụp màn hình bằng Ctrl+V (Windows/Linux) hoặc Cmd+V (macOS), hoặc dùng **Thêm ảnh** để chọn file trên thiết bị. Hỗ trợ PNG, JPEG, WebP và GIF, tối đa 10 đính kèm mỗi lượt; mỗi ảnh gốc tối đa 12 MB và được tối ưu xuống 1 MB khi cần. Nếu trình duyệt không cung cấp dữ liệu ảnh khi copy file từ trình quản lý file, hãy dùng **Thêm ảnh**. HEIC/TIFF cần chuyển sang định dạng được hỗ trợ.

#### Tệp phương tiện trong phiên

Xem [Tệp phương tiện và nơi lưu](session-media.md#tệp-phương-tiện-và-nơi-lưu) để biết vị trí trên máy thực thi và khi nào tệp bị xóa.

Trong Terminal Agent hoặc Team, mở **Công cụ phiên → Tệp phương tiện** để xem các tab **Hình ảnh**, **Video**, **Audio** và **Khác**. Có thể nghe M4A, MP3, WAV và các định dạng mà trình duyệt hỗ trợ ngay trong phiên. Danh mục hiển thị ảnh của phiên và những tệp được phiên nhắc đến trong thư mục làm việc, không quét toàn bộ máy. Nếu thiếu một tệp kết quả, yêu cầu agent ghi đường dẫn rồi làm mới danh sách. Agent Harbor lưu bản sao riêng trên máy chạy phiên, tối đa 64 MiB mỗi tệp và 512 MiB/512 tệp mỗi phiên. Phiên lưu trữ vẫn xem và tải được các bản sao ở chế độ chỉ đọc. Xóa phiên sẽ dọn bản sao của phiên, không xóa tệp gốc trong project.

Có thể xem trước ảnh, video mà trình duyệt hỗ trợ, Markdown, PDF, văn bản và phần chữ của Word DOCX. Các định dạng khác như Word DOC cũ có thể tải xuống. Giới hạn mỗi tệp là 64 MiB. Chọn nhiều tệp ở các tab rồi bấm **Phản hồi cho agent** để chèn đường dẫn vào ô nhập; tệp vẫn ở máy thực thi và chỉ gửi tham chiếu khi bạn bấm gửi. Trong Team, có thể bấm **Trả lời** dưới tin nhắn của mình hoặc của Agent Harbor để trích dẫn tin nhắn đó.

#### Phiên shell

Trong cùng form tạo terminal, chọn **Shell**, đặt tên và chọn project. Shell dùng quyền của user chạy backend/SSH; không cần tài khoản AI. Có thể chạy `git status`, script của project hoặc lệnh kiểm thử tại đây.

Trên macOS, phiên Shell mới dùng Zsh có dấu nhắc mặc định và đầu ra `ls` có màu. Phiên đang mở và dấu nhắc tự chỉnh vẫn giữ nguyên.

![Phiên shell trong project](screenshots/vi/12-shell-session.jpg)

Đóng tab hoặc đổi máy chỉ ngắt phần xem; phiên tmux tiếp tục chạy. Để xóa, bấm **×** trong dòng danh sách hoặc **··· → Xóa phiên**, rồi nhập đúng tên phiên. Kết thúc terminal đang chạy sẽ dừng agent và lệnh; đóng tab thì không. Khởi động lại máy chủ hoặc kết thúc tiến trình ở cấp hệ điều hành không giữ được tiến trình đang chạy. Danh sách tiến trình ngoài workspace chỉ để xem, không gắn lại PTY của terminal bất kỳ.

![Hộp xác nhận xóa yêu cầu nhập đúng tên phiên](screenshots/vi/24-terminal-delete-confirmation.jpg)

Trong terminal agent, **Enter** gửi yêu cầu khi rảnh hoặc đưa vào hàng đợi khi đang xử lý; **Shift + Enter** xuống dòng. Khi ô nhập trống, nút gửi đổi thành **Tạm dừng** lúc đang chạy và **Tiếp tục** lúc đã dừng. **Sửa yêu cầu** chỉ hiện khi có công việc tạm dừng, điền lại nội dung cùng ảnh/tệp cũ; áp dụng sẽ chạy bản sửa trước hàng đợi. **Steer** khi tạm dừng bỏ lệnh cũ và chạy yêu cầu được chọn. **Hủy lệnh** ngắt lượt hiện tại, bỏ phần tiếp tục và giữ các yêu cầu còn lại trong hàng đợi. Shell giữ cách nhập lệnh trực tiếp.

Biểu tượng vòng quota trên thanh terminal agent hiển thị xanh khi còn trên 60%, vàng khi còn trên 20% đến 60%, đỏ khi còn tối đa 20%. Chạm hoặc rê chuột để xem từng giới hạn; màu dựa trên phần trăm thấp nhất còn hiệu lực. Thanh tự làm mới mỗi phút khi đang hiển thị; bấm biểu tượng để cập nhật ngay. Chưa có dữ liệu hoặc dữ liệu đã hết hạn thì vòng có màu xám. Codex đọc rate limit của hồ sơ; Claude và Antigravity cung cấp qua status line ở các bản hỗ trợ sau khi có hoạt động. Số liệu nhập tay được ghi rõ nguồn.

<a id="vi-teams"></a>

### 6. Tạo team và cấu hình agent

Trước tiên, tạo và đăng nhập ít nhất **hai hồ sơ agent**. Team có thể dùng các tài khoản cùng provider hoặc phối hợp Codex, Claude và Antigravity.

1. Mở **Agent Teams → Tạo team mới** (biểu tượng thêm team).
2. Đặt tên team và chọn/tạo **folder trống trên máy đang chọn**.
3. Chọn **2–10 tài khoản** rồi bấm **Tạo team**.
4. Chọn team vừa tạo trong dropdown; mở tab **Cấu hình team & agent** để chỉnh thành viên.

![Đặt tên và chọn folder cho team mới](screenshots/vi/14a-create-team-details.jpg)

![Chọn tài khoản để tạo team](screenshots/vi/14-create-team.jpg)

Codex và Claude dùng bản sao hồ sơ riêng. Riêng Antigravity liên kết trực tiếp hồ sơ gốc, gồm đăng nhập và model/effort; không sao chép xác thực. Mỗi hồ sơ Antigravity chỉ thuộc một team cho đến khi được gỡ hoặc team được xóa. Cần dừng các phiên team trước khi giải phóng hồ sơ. Cấu trúc bản sao Codex/Claude:

```text
my-team/
  team.json
  agents/
    1-planner/
      agent.md
      config.json
      auth/
    2-developer/
      agent.md
      config.json
      auth/
```

Trong **Cấu hình team & agent**:

- **Thông tin agent:** tên hiển thị, model, effort, nội dung `agent.md` và quyền. Ví dụ Planner điều phối, Developer thực hiện, Reviewer kiểm tra. Tất cả nhà cung cấp có nút **Model và effort** trong Tài khoản agents. Antigravity cho chọn tại cả Tài khoản và Team; đổi ở một nơi sẽ cập nhật cùng cấu hình đã lưu. Effort theo model đang chọn. Cấu hình tài khoản áp dụng cho terminal riêng mới/khôi phục; cấu hình team áp dụng cho phiên team mới, hội thoại team hiện có giữ cấu hình đã lưu. Cảnh báo dùng chung và đường dẫn gốc hiển thị trong Thông tin agent. Thành viên clone cũ được chuyển sang dùng hồ sơ nguồn trong cấu hình team; tạo phiên team mới để áp dụng cho các phiên từng dùng clone.
- **Rules/Skills:** thêm thư mục chung chứa rules, skills hoặc cả hai rồi áp dụng cho tất cả agents. Bỏ một thư mục chung sẽ gỡ áp dụng ở các agent của team. Dùng danh sách rules/skills dưới từng agent để chọn thư mục riêng; nếu đã chọn riêng một thư mục, nó vẫn được giữ cho agent đó.
- **Thư mục dùng chung:** chọn provider và nguồn Codex/Claude/Antigravity tương ứng, rồi áp dụng cho các agent cùng loại. Không dùng tính năng này để chia sẻ file đăng nhập.
- Worker ở chế độ Mặc định chuyển các yêu cầu cấp quyền từ CLI cho leader. Ask leader dùng thêm chế độ công cụ chặt hơn nếu CLI hỗ trợ. Full Access thông thường độc lập theo từng agent, kể cả khi Leader có sudo. Broker chỉ cấp sudo cho cây tiến trình Leader đã xác minh. Phê duyệt của worker có phạm vi thao tác hoặc lượt được yêu cầu.

![Skills, nguồn dùng chung và thành viên team](screenshots/vi/15-team-settings.jpg)

![Danh sách skills riêng của một agent trong team](screenshots/vi/25-team-agent-skills.jpg)

![Chỉnh model, effort, quyền và agent.md](screenshots/vi/16-edit-agent.jpg)

Chọn model mà tài khoản hỗ trợ. Codex đọc catalog theo hồ sơ; Claude/Antigravity nhận tên model/alias phù hợp. Thay đổi thư viện agent/model/rules/skills áp dụng khi tạo phiên mới; phiên đang chạy giữ cấu hình đã chụp, trừ các thay đổi được lưu qua **Cấu hình phiên**.

**Thêm thành viên vào team có sẵn:** mở **Cấu hình team & agent → Thêm agents**, chọn tài khoản chưa có trong team và xác nhận. Giới hạn team được tạo là 10 thành viên. Tạo phiên mới để sử dụng thành viên vừa thêm.

![Bổ sung agent vào team](screenshots/vi/21-add-team-agent.jpg)

**Gỡ khỏi team** cần đọc kỹ hộp xác nhận: với clone do team tạo, thao tác hiện tại xóa vĩnh viễn folder clone; tài khoản nguồn và lịch sử được giữ. Với hồ sơ nguồn chỉ được liên kết, thao tác gỡ liên kết. **Xóa team** bỏ team khỏi danh sách và lưu trữ các clone, giữ folder/lịch sử; dừng các phiên liên quan trước khi xóa. Ảnh [cấu hình team](screenshots/vi/15-team-settings.jpg) cho thấy vị trí các thao tác này.

<a id="vi-team-work"></a>

### 7. Giao việc và làm việc tiếp với team

1. Chọn team, mở tab **Phiên làm việc** và bấm **Tạo phiên / +**.
2. Đặt tên phiên và chọn folder project cần làm việc.
3. Chọn 2–10 thành viên và **Trưởng nhóm**.
4. Điền **Rule điều phối chung** và **Nhiệm vụ của team**.
5. Bấm **Bắt đầu team**.

Rule mặc định lấy từ hai file Markdown tiếng Việt/tiếng Anh trong `server/modules/teams/rules/`, theo ngôn ngữ giao diện. Chọn **Nhập .md từ thiết bị này** hoặc **Nhập .md từ máy chủ** để điền nội dung vào editor (tối đa 64 KiB UTF-8). Nội dung chỉ được lưu riêng cho phiên khi bấm Bắt đầu team hoặc Lưu cấu hình. Tab Agent.md dùng thao tác tương tự nhưng chỉ lưu cho agent đang chỉnh.

![Đặt tên phiên, project và thành viên tham gia](screenshots/vi/17a-team-participants.jpg)

![Ô nhập nhiệm vụ cho phiên team mới](screenshots/vi/17-create-team-session.jpg)

![Tên phiên, thư mục dự án và rule điều phối chung](screenshots/vi/17b-team-coordination.jpg)

Ví dụ rule điều phối: “Trưởng nhóm phân tích yêu cầu, chia việc theo vai trò, chờ phản hồi, yêu cầu sửa nếu cần và tổng hợp kết quả kèm các kiểm tra đã chạy.” Ví dụ nhiệm vụ: “Đọc app.js, đề xuất kiểm thử cho greeting và báo cáo; chưa thay đổi mã nguồn.”

Trưởng nhóm có thể giao việc cho nhiều thành viên chạy song song, nhận phản hồi rồi điều phối vòng tiếp theo. Mỗi thành viên giữ phiên CLI riêng trong phiên team. Một yêu cầu có tối đa 12 vòng phân công và lượt tổng hợp cuối; không đồng nghĩa có thể chạy vô hạn.

**Đọc kết quả và gửi tiếp:** chọn phiên ở cột trái để xem hội thoại, giờ tạo phiên và mốc giờ trên từng yêu cầu, phản hồi. Thanh bên desktop chỉ hiện thư mục và phiên của team đang chọn. Menu mobile nhóm phiên theo team; mở một phiên sẽ tự chọn đúng team tương ứng. Mở phần trao đổi để xem tin nhắn giữa các agent. Kết quả hỗ trợ Markdown, bảng và khối mã. Nhập yêu cầu tiếp theo ở cuối: Enter gửi, Shift + Enter xuống dòng.

![Hội thoại team với kết quả Markdown và ô gửi tiếp](screenshots/vi/18-team-conversation.jpg)

![Menu robot và danh sách agent thuộc phiên đang chọn](screenshots/vi/23-team-agents-roster.jpg)

Menu **robot** chứa **Danh sách agent** và **Luồng agent**. Icon **danh sách** mở Công cụ phiên; menu **···** có **Thông tin phiên**, **Tạm dừng / Tiếp tục phiên** và **Kết thúc phiên**. Thông tin phiên mở cấu hình project, thành viên, trưởng nhóm và rule điều phối. Rule, quyền và timeout chỉnh trong lúc đang chạy sẽ áp dụng từ yêu cầu tiếp theo. Tạm dừng giữ hội thoại và hàng đợi; tiếp tục không chạy lại phần đã hoàn tất. Team tự tạm dừng sau một giờ rảnh. **Kết thúc phiên** hoặc nút **×** ở danh sách sẽ xóa vĩnh viễn phiên cùng lịch sử, bộ nhớ, hàng đợi và đính kèm do app quản lý sau khi nhập đúng tên; không xóa hồ sơ agent hay tệp project.

Khi team đang xử lý, Enter đưa yêu cầu tiếp theo vào hàng đợi. Dùng **Steer**, **Sửa** hoặc **Hủy** ở trên ô nhập. Trưởng nhóm nhận Steer ở lượt điều phối kế tiếp; Codex đang chạy cũng có thể nhận trực tiếp. **Sửa yêu cầu** với lượt tạm dừng sẽ điền lại nội dung và đính kèm để chạy bản sửa trước hàng đợi. **Hủy lệnh** bỏ phần tiếp tục hiện tại và giữ các yêu cầu còn lại. Runtime cũ có thể chưa có đủ điều khiển hàng đợi. Các thao tác này không hoàn tác tệp đã sửa.

![Sửa cấu hình một phiên team có sẵn](screenshots/vi/22-team-session-settings.jpg)

Trong **Thông tin máy chủ**, bật **Full access + sudo** khi thật sự cần quyền quản trị. Xác thực một lần trên máy thực thi; cấp grant riêng theo phiên, không cần nhập lại khi tạm dừng/mở lại. Mật khẩu giữ trong bộ nhớ, thu hồi khi tắt hoặc dịch vụ restart; worker chuyển việc đặc quyền lên leader. Full Access thông thường được giữ theo từng agent; chỉ Leader được cấp sudo theo tiến trình đã xác minh. Agents chung tài khoản hệ điều hành không có ranh giới cách ly OS riêng. Repo có script thiết lập sudo dành cho quản trị viên; đây không phải bước bắt buộc của quickstart.

**Xem luồng agent:** chọn **robot → Luồng agent** hoặc tab **Luồng Agent · điều phối realtime**. Chọn node/thông điệp để xem agent nào nhận việc, trạng thái, PID, session/thread và nội dung trao đổi. Đây là thông điệp phối hợp được chia sẻ, không phải suy nghĩ nội bộ của model.

![Sơ đồ trưởng nhóm, Team Runner và các thành viên](screenshots/vi/19-team-flow.jpg)

### Lưu trữ và mở lại phiên

1. Trong menu **···** của phiên Terminal hoặc Team, chọn **Lưu trữ** và xác nhận dừng các kết nối, tiến trình do phiên quản lý. Bản nén giữ lịch sử và checkpoint đã lưu, không giữ tiến trình sống.
2. Bấm icon lưu trữ ngay cạnh **+** ở danh sách phiên. Trong Terminal, bạn cũng có thể mở tab **Đã lưu trữ**. Kho hiển thị theo thư mục dự án và ngày giờ lưu. Chọn một phiên để đọc đầu ra hoặc hội thoại đã lưu. Mở **···** cạnh phiên để **Bỏ lưu trữ** hoặc **Xóa**; khi xóa vẫn cần nhập đúng tên phiên.
3. Chỉ nhập **mật khẩu sudo của tài khoản thực thi trên máy đang chọn** nếu phiên từng bật sudo (hoặc bản lưu CLI cũ không còn ghi nhận cài đặt này). Phiên không dùng sudo mở lại mà không hỏi mật khẩu. Mở từ localhost trực tiếp hoặc qua HTTPS đến dịch vụ. Mật khẩu chỉ dùng để xác thực lần mở này, không lưu vào kho và không cấp sudo cho agent.
4. Đợi nạp lại ngữ cảnh. Nếu thành viên Team đã bị xóa hoặc thay đổi, chọn agent tương thích. Agent mới có thể đọc lịch sử chung của Team nhưng không dùng phiên hội thoại native của agent cũ.

Chọn **Ghim** hoặc **Bỏ ghim** từ menu **···** cạnh tên phiên. Phiên được ghim lên đầu thư mục dự án. Bạn cũng có thể ghim thư mục lên đầu danh sách bằng menu của chính thư mục. Ghim được lưu trên trình duyệt hiện tại, riêng cho từng máy chủ và loại phiên.

Khôi phục trở về checkpoint cuối đã lưu, không tự chạy lại yêu cầu bị ngắt. Shell lấy lại thư mục và đầu ra đã lưu, không khôi phục job hay biến trong bộ nhớ. Việc nối lại provider cần checkpoint hợp lệ và hồ sơ đăng nhập tương thích. Team nối lại provider khi bạn gửi yêu cầu kế tiếp. Nếu không xác minh được checkpoint hoặc tiến trình đã dừng, app sẽ không báo lưu trữ thành công. Windows native không hỗ trợ, hãy chọn macOS/Linux hoặc WSL. Tiến trình tự tách khỏi phiên quản lý có thể không dừng theo. Lịch sử có thể chứa dữ liệu nhạy cảm: nén không phải mã hóa, cần giữ thư mục dữ liệu ở chế độ riêng tư.

<a id="vi-usage"></a>

Worker có thể tham khảo leader khi gặp phần việc rủi ro cao, khó kiểm soát hoặc phức tạp cần thêm hướng dẫn. Worker nêu câu hỏi, lý do và phương án đề xuất; runner chuyển thành trao đổi **Tham khảo leader**. Nhiệm vụ ở trạng thái chờ cho đến khi leader giao hướng dẫn tiếp tục; tiêu chí nghiệm thu và quyền thực thi vẫn được kiểm tra. Rule điều phối mặc định có hướng dẫn này; nội dung tùy chỉnh của mỗi phiên được giữ riêng. Cả Leader và Worker nhận nội dung rule, nhưng rule không mở rộng quyền thực thi.

Runner giảm ngữ cảnh trùng bằng cách chỉ gửi lại hướng dẫn, roster và nhiệm vụ khi có thay đổi đã xác nhận theo từng phiên native. Cả leader và worker dùng tham chiếu tới nội dung trùng chính xác giữa vai trò, phân công, hội thoại và checkpoint. Checkpoint chỉ gửi các nhiệm vụ thay đổi sau lượt nhận thành công trong đúng phiên native; lỗi gửi không đánh dấu đã nhận. Nội dung, bằng chứng và tiêu chí nghiệm thu được giữ nguyên, không tóm tắt hoặc cắt bớt. Dòng đang xử lý/duyệt quyền hiển thị logo đúng agent. Phiên cũ đang chờ tự nâng cấp ở lần gửi tiếp theo và giữ lịch sử native. Hướng dẫn/catalog do CLI tự tạo vẫn có thể chiếm nhiều token input.

### 8. Usage, quota và chi phí

Trong một phiên team, mở **Danh sách agent** rồi bấm tên agent hoặc vòng quota để xem tổng **Token input** và **Token output** của riêng agent đó trong phiên đang mở. Quota tài khoản vẫn hiển thị riêng. Hộp thoại làm mờ nền và hiển thị vai trò (kèm hướng dẫn agent.md), model, effort và quyền theo cấu hình đã lưu của phiên. Token input gồm cả ngữ cảnh và lịch sử gửi lại qua các lượt; quota 5 giờ/tuần là hạn mức tài khoản dùng chung cho nhiều phiên. Số liệu tự cập nhật khi hộp thoại đang mở; thiếu dữ liệu hiển thị **—**, lịch sử thiếu được đánh dấu để tránh hiểu nhầm là tổng đầy đủ. Hộp thoại có thêm **Lượt gọi model gần nhất**, tách **Input đọc từ cache** và **Input ngoài cache**; đây là một lượt gọi model, không phải toàn bộ một yêu cầu người dùng. Tổng token phiên là số tích lũy, nên vẫn tăng qua các lượt. Input Antigravity được cộng thêm cache được CLI báo cáo để cùng cách tính với Codex/Claude; tổng của phiên cũ có thể tăng do sửa thống kê, không có nghĩa phát sinh lượt gọi mới. Số input ngoài cache không thay thế số liệu quota/chi phí của nhà cung cấp.

Trong **Agent Teams → Usage**, bấm **Làm mới usage**. Antigravity đọc quota thật bằng `agy usage --json`, hiển thị riêng từng nhóm model với giới hạn 5 giờ/tuần. Mốc reset chỉ hiện khi CLI có trả về; token tài khoản chưa có nguồn sẽ giữ trạng thái chưa xác định. Dữ liệu được gắn với tài khoản nguồn của agent và có thể bao gồm hoạt động ngoài team. Các clone dùng chung tài khoản có thể dùng chung quota; **không cộng các phần trăm quota** để suy ra quota team. Không có số liệu sẽ hiển thị chưa có dữ liệu, không coi là 0.

![Usage theo từng tài khoản nguồn — số liệu demo](screenshots/vi/20-team-usage.jpg)

Trong quản lý tài khoản, dùng **Kiểm tra** để đọc trạng thái; quota Codex có thể được cập nhật qua nguồn hỗ trợ. Chi phí API/ngân sách nhập tay là số liệu do người dùng cung cấp, không phải hóa đơn tự động của nhà cung cấp. Nhóm tài khoản gốc và clone được minh họa ở [màn hình tài khoản](screenshots/vi/08-agent-accounts.jpg).

### Nhật ký prompt và input token

Hàng đợi yêu cầu nằm trên **Tương tác trực tiếp** trong terminal. Mặc định thu gọn, hiển thị tin đầu tiên và tổng số tin. Bấm tiêu đề để mở rộng: tối đa 3 hàng tin rồi cuộn, vẫn có Steer/Sửa/Hủy. Trạng thái mở rộng được nhớ theo phiên trong giao diện. Khi đang bôi đen nội dung hàng đợi, cập nhật hiển thị được hoãn đến khi bỏ chọn để giữ vùng copy.

Trong tab **Terminals** của Admin, chọn **Chat · Beta** để xem phiên Codex, Claude hoặc Antigravity dưới dạng hội thoại, với phản hồi Markdown và hoạt động công cụ có thể mở rộng. Chọn **Terminal** để trở lại màn hình CLI. Hai giao diện dùng chung phiên đang chạy, hàng đợi, đính kèm và bản nháp; trình duyệt ghi nhớ lựa chọn. Phiên Shell và đăng nhập giữ giao diện terminal.

Chat Beta đọc hội thoại CLI đã lưu và cập nhật khi đang mở. Phiên mới có thể chỉ hiện phản hồi đầu tiên sau khi CLI cung cấp ID hội thoại. Dùng **Terminal** cho thiết lập ban đầu, hộp duyệt quyền, menu CLI và toàn bộ đầu ra terminal. Beta hiển thị phần hội thoại gần nhất và không đưa nội dung suy luận nội bộ lên giao diện. Máy chủ web và máy SSH thực thi đều cần backend đã cập nhật.

Trên mobile, tin nhắn của bạn nằm trong bóng chat bên phải và phản hồi agent hiển thị bên trái. Hàng trạng thái và nút **Hủy lệnh** được ẩn trong Chat Beta; nút dừng nhỏ vẫn ở ô nhập. Văn bản mới hiện dần khi nhận được từ lịch sử CLI, còn lịch sử cũ hiển thị ngay. Đây là hiệu ứng hiển thị tăng dần: CLI chỉ ghi sau khi xong một đoạn thì chat cũng phải chờ đoạn đó, chưa nhận từng token trực tiếp từ model.

Trên desktop, kéo chuột chọn chữ terminal rồi dùng Ctrl+C/Cmd+C, menu Copy của trình duyệt hoặc **Sao chép**. Vùng chữ đã chọn được giữ ổn định khi Codex/TUI vẽ lại; bỏ chọn để thấy lại màn hình mới nhất. **Chọn tất cả** lấy snapshot toàn bộ history hiện có để copy. Agent vẫn chạy bình thường trong lúc chọn chữ. Mobile tiếp tục dùng chọn chữ native của thiết bị.

Trong **Luồng agent → Nhật ký raw prompt**, xem từng prompt Harbor đã gửi theo timeline thực tế, lọc leader/worker và mở nguyên văn kèm model/effort/quyền. Có cả steer và review phụ; API trực tiếp còn hiển thị JSON mỗi lần gọi model và usage khi provider cung cấp. Log bắt đầu từ lượt chạy sau cập nhật, được lưu ngoài context agent. Xem [giải thích input token, cache và giới hạn log CLI](team-input-tokens.vi.md).

![Nhật ký raw prompt với một lượt gửi và dữ liệu token mẫu](screenshots/vi/24-team-raw-prompt.jpg)

### Review code và xem web local

Trong terminal hoặc phiên team, các mục được xếp **Ảnh trong phiên → Code change → Web preview**, dùng được với mọi provider. Bấm Ảnh trong phiên, Code change hoặc Web preview để mở toàn màn hình; **Quay lại terminal** hoặc Escape trở về phiên đang chạy. Giao diện hỗ trợ desktop và mobile.

Code change hiển thị cây thư mục/file như Git changes, kèm trạng thái thêm/sửa/xoá/đổi tên và số dòng thay đổi. Chọn một file để xem diff. **Theo câu hỏi** cho phép chọn từng yêu cầu gửi qua Harbor: so sánh trước khi chạy với lúc kết thúc, kể cả code đã commit trong lượt đó; khi đang chạy, bấm Làm mới để đọc thay đổi hiện tại. Diff của câu hỏi đã xong được giữ cố định, không gộp thay đổi của câu hỏi sau hoặc code đã có từ trước. **Commit mới nhất** chỉ hiện commit mới nhất kể từ mốc phiên, không gộp code chưa commit. Desktop đặt cây file bên cạnh diff; mobile đặt cây phía trên.

Mốc theo câu hỏi được lưu từ bản cập nhật này; câu hỏi cũ và nội dung gõ trực tiếp vào CLI không có lịch sử trước/sau để dựng lại. Nếu chưa có mốc câu hỏi, màn hình tự chuyển sang commit mới nhất. Nếu workspace từng được nhiều phiên dùng chung, diff vẫn kèm cảnh báo: thay đổi trong cùng khoảng thời gian có thể đến từ phiên khác; phần Approve/Từ chối được ẩn và API chặn duyệt. Với workspace riêng, bạn có thể **Approve** hoặc **Từ chối**, kèm ghi chú cho từng câu hỏi/commit. Quyết định được lưu cho đúng phạm vi thay đổi; nếu code đổi, phải review lại. Quyết định không tự commit, hoàn tác file hoặc chặn agent thực thi.

Để preview, chạy dev server trong terminal trên máy đang chọn rồi bấm Web preview. Trang tự mở URL đã lưu của phiên, hoặc `http://localhost:5173/` nếu chưa có URL; có thể đổi địa chỉ và bấm mũi tên/Enter. Trên mobile, thanh điều khiển dùng chữ nhỏ, thanh URL gọn và trang web giữ bố cục responsive theo chiều rộng điện thoại. Ứng dụng tải web qua server local hoặc SSH, không cần public port của dev server. Dùng **Làm mới** sau khi code thay đổi. Preview sandbox chưa hỗ trợ WebSocket/HMR, đăng nhập bằng cookie, browser storage/service worker hoặc mọi ứng dụng dùng origin/path đặc thù. Máy giao diện và máy SSH đều cần backend đã cập nhật.

### Nhập bằng giọng nói

Nút micro nằm trong ô nhập của mọi terminal agent và phiên team, ngay cạnh nút Gửi, với vùng chạm 44px trên desktop/mobile. Bấm icon micro để hiện menu Tiếng Việt/English, chọn ngôn ngữ để bắt đầu nhận dạng và cấp quyền micro khi trình duyệt yêu cầu. Bấm micro lần nữa để dừng. Voice mặc định nhận tiếng Việt (`vi-VN`), độc lập với ngôn ngữ giao diện; trình duyệt ghi nhớ lựa chọn voice cho cả terminal và team. Kết quả cuối cùng được chèn tại con trỏ; bạn có thể sửa rồi bấm **Gửi** hoặc Enter. Chỉ mở hoặc đóng menu ngôn ngữ sẽ không bắt đầu ghi âm.

Chỉ dùng được qua HTTPS hoặc localhost và trình duyệt có `SpeechRecognition`/`webkitSpeechRecognition`; trình duyệt không hỗ trợ vẫn cho gõ và có thể dùng micro của bàn phím thiết bị. Đổi phiên, rời màn hình nhập, ẩn trang hoặc đăng xuất sẽ tắt micro. Team cập nhật hội thoại vẫn giữ phiên nhận dạng đang mở. Agent Harbor nhận chữ và không tải/lưu bản thu âm trên server; dịch vụ nhận dạng của trình duyệt có thể gửi âm thanh ra ngoài và cần mạng. Xem [giới hạn của Web Speech API](https://developer.mozilla.org/en-US/docs/Web/API/SpeechRecognition).

<a id="vi-operations"></a>

### 9. Vận hành, dữ liệu và khắc phục lỗi

**Thông báo hoàn tất:** Bấm chuông trên thanh trên cùng và cấp quyền thông báo.
Trên iPhone/iPad (iOS/iPadOS 16.4 trở lên), mở trang HTTPS bằng Safari, chọn
**Chia sẻ → Thêm vào Màn hình chính**, rồi mở Agent Harbor từ biểu tượng đó và
bật chuông trong app. Nếu trước đây đã thêm dạng dấu trang mở trình duyệt, hãy
thêm lại sau khi cập nhật app. Khi trình duyệt chưa hỗ trợ thông báo, bấm chuông
sẽ hiện hướng dẫn thiết lập.

**Quản lý dịch vụ native:**

```sh
agent-harbor status
agent-harbor stop
agent-harbor start
agent-harbor restart
agent-harbor uninstall
```

Để đổi cổng dịch vụ localhost đã cài, chạy `agent-harbor start 4333` rồi mở
`http://localhost:4333`. Lệnh khởi động lại dịch vụ nếu đang chạy và lưu cả cổng
mới lẫn địa chỉ truy cập. Những lần `start` và `restart` sau giữ cổng đã lưu;
chạy lại `install` sẽ đưa về cổng 4310. Cổng phải là số nguyên từ 1 đến 65535.
Linux/WSL cần `systemctl --user` hoạt động.

Trên macOS, log ở `~/.local/share/terminal-monitor/service.log` và `service-error.log`; trên Linux dùng `journalctl --user -u agent-harbor -f`. Dịch vụ thuộc tài khoản người dùng hiện tại. Đóng trình duyệt hoặc restart web không dừng các phiên tmux đang chạy trên máy chủ.

`agent-harbor uninstall` dừng và xóa dịch vụ web, đồng thời xóa vĩnh viễn `~/.local/share/terminal-monitor/` (ảnh, message, database, cấu hình và hồ sơ bên trong). Hồ sơ và project bên ngoài được giữ. Các phiên tmux không bị dừng; socket được chuyển sang thư mục riêng bên cạnh và lệnh in đường dẫn để attach thủ công bằng `tmux -S <path> attach`. Cài lại không khôi phục danh sách phiên trên web. Agent đang chạy phụ thuộc file đã xóa có thể lỗi hoặc tạo lại dữ liệu.

**Docker tùy chọn:** `docker compose up -d --build` vẫn chạy được, nhưng container Linux có volume, hồ sơ CLI và workspace riêng. Dừng dịch vụ native trước khi dùng cùng cổng. Không chạy `docker compose down -v` trừ khi muốn xóa volume Docker.

| Dữ liệu | Vị trí / hành vi |
| --- | --- |
| Database, đăng ký máy, phiên, log, ảnh tạm | `~/.local/share/terminal-monitor/` trên máy chủ; bản chạy thủ công có thể đổi bằng `DATA_DIR` |
| Hồ sơ agent cá nhân / team | Các folder trên máy chủ được chọn khi tạo hồ sơ và team |
| Hồ sơ mặc định | `~/.codex`, `~/.claude`, `~/.gemini` của người dùng cài dịch vụ |
| Mật khẩu quản trị / token web | Lưu dưới dạng băm; đăng nhập web có thời hạn |
| API key và mật khẩu SSH đã lưu | File riêng được giới hạn quyền; quyền file không thay thế mã hóa ổ đĩa |
| Project làm việc | File nằm trên máy thực thi, không được sao chép về máy xem web tự động |

Không commit auth file, token, private key, database hoặc dữ liệu chạy vào Git. Dịch vụ đã cài chỉ lắng nghe trên loopback, mặc định cổng 4310 hoặc cổng đã lưu bằng `start [port]`; localhost của thiết bị khác không trỏ đến máy chủ này. Đặt cấu hình VPN, domain, đường dẫn chứng chỉ và dịch vụ riêng ngoài repo. Truyền các biến môi trường của app qua cấu hình dịch vụ do bạn quản lý để truy cập từ xa; xem [cấu hình mạng](network-access.md).

| Triệu chứng | Kiểm tra / xử lý |
| --- | --- |
| Không mở được localhost:4310 | Chạy `agent-harbor status`, xem log dịch vụ và kiểm tra cổng 4310 có bị tiến trình khác chiếm không |
| Máy hiện tại xuất hiện nhưng chưa chạy được phiên | Cài tmux và CLI cần dùng trên máy chủ, rồi đăng nhập hồ sơ |
| Có agent mặc định ngay sau thêm máy | Đây là tham chiếu hồ sơ CLI hệ thống; thêm hồ sơ riêng nếu muốn tách tài khoản |
| Gỡ máy bị từ chối dù có nút mới | Chạy `agent-harbor install` từ checkout mới và tải lại trang |
| SSH không kết nối | Thử `ssh …` trên máy chủ; kiểm tra key/known_hosts, Node/tmux trên máy đích và đường dẫn repo |
| Không thấy thay đổi giao diện | Chạy `agent-harbor install` sau khi cập nhật mã nguồn, rồi tải lại trình duyệt |
| Hộp chọn folder không mở | Tải lại trang; bộ duyệt folder mở ngay trong web và cần kết nối tới máy thực thi |
| Quota trống hoặc CLI chưa xác định trạng thái | Kiểm tra provider/tài khoản; không suy ra có quyền dùng model chỉ từ việc tạo hồ sơ |

Các màn hình để đối chiếu: [thiết lập](screenshots/vi/01-first-run.jpg), [máy SSH](screenshots/vi/07-ssh-configuration.jpg), [hồ sơ agent](screenshots/vi/08-agent-accounts.jpg), [usage](screenshots/vi/20-team-usage.jpg).

Kiểm tra dành cho người phát triển: `npm test`, `npm run build`. Cấu trúc mã nguồn: [docs/project-structure.md](project-structure.md). Chi tiết API và kiểm chứng: [docs/api.md](api.md), [docs/verification.md](verification.md).
