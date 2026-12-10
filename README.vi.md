# Agent Harbor

**Không gian làm việc trên trình duyệt cho coding agent, shell và các nhóm agent.**

[English](README.md) · **Tiếng Việt**

![Agent Harbor — hội thoại team minh họa](docs/screenshots/18-team-conversation.jpg)

> **Về ảnh minh họa:** Ảnh được chụp từ ứng dụng với dữ liệu demo riêng. Phản hồi agent, trạng thái tài khoản, model và quota là dữ liệu mô phỏng để minh họa; không gọi dịch vụ AI thật. Phần lớn ảnh hướng dẫn dùng giao diện tiếng Việt; ảnh bộ chọn ngôn ngữ minh họa cả hai ngôn ngữ. Đường dẫn và cổng trong ảnh thuộc môi trường demo. Ứng dụng hiện hỗ trợ cả tiếng Anh và tiếng Việt, mặc định là tiếng Anh. Địa chỉ khởi động thông thường là **http://localhost:4310**.

<a id="vi"></a>
## Hướng dẫn sử dụng

[Yêu cầu môi trường](#vi-requirements) · [Clone và chạy](#vi-start) · [Thêm máy](#vi-servers) · [Thêm agent](#vi-agents) · [Agent và shell](#vi-sessions) · [Tạo team](#vi-teams) · [Làm việc với team](#vi-team-work) · [Usage](#vi-usage) · [Vận hành và dữ liệu](#vi-operations)

### Agent Harbor làm được gì?

| Tính năng | Cách dùng nhanh | Ảnh minh họa |
| --- | --- | --- |
| Quản lý nhiều máy | Thêm máy hiện tại hoặc máy SSH, chuyển máy trên thanh trên cùng | [Chọn máy](docs/screenshots/03-server-menu.jpg) |
| Quản lý hồ sơ agent | Thêm hồ sơ Codex, Claude hoặc Gemini; dùng riêng hoặc dùng hồ sơ CLI mặc định | [Tài khoản](docs/screenshots/08-agent-accounts.jpg) |
| Terminal agent | Chọn agent, tài khoản và thư mục project để mở phiên | [Phiên agent](docs/screenshots/13-agent-session.jpg) |
| Shell | Mở shell trên máy đang chọn để chạy lệnh trong project | [Phiên shell](docs/screenshots/12-shell-session.jpg) |
| Team nhiều agent | Tạo team 2–6 thành viên, giao vai trò và chọn trưởng nhóm cho từng phiên | [Tạo team](docs/screenshots/14-create-team.jpg) |
| Hội thoại team | Giao nhiệm vụ, xem kết quả Markdown và gửi yêu cầu tiếp theo | [Hội thoại](docs/screenshots/18-team-conversation.jpg) |
| Sơ đồ điều phối | Xem trưởng nhóm giao việc, các thành viên phản hồi và trạng thái kết nối | [Luồng agent](docs/screenshots/19-team-flow.jpg) |
| Cấu hình team | Sửa vai trò, model, effort, quyền, skills và nguồn tài nguyên dùng chung | [Cấu hình](docs/screenshots/15-team-settings.jpg) |
| Usage | Xem quota/token theo tài khoản nguồn; hiển thị nguồn và thời điểm đo | [Usage](docs/screenshots/20-team-usage.jpg) |

<a id="vi-requirements"></a>
### 1. Thư viện và môi trường cần cài

**Máy chạy giao diện** là máy chạy `npm start`. **Máy chạy agent** có thể là chính máy đó hoặc máy được kết nối qua SSH.

| Thành phần | Khi nào cần? | Ghi chú |
| --- | --- | --- |
| Git | Clone/cập nhật repo | Kiểm tra bằng `git --version` |
| Node.js ≥ 22.13 | Máy chạy giao diện và mọi máy chạy agent | Dùng bản Node còn được hỗ trợ; kiểm tra `node --version` |
| npm | Cài dependency và chạy ứng dụng | Có trong bản cài Node thông thường; kiểm tra `npm --version` |
| tmux | Mỗi máy thực thi terminal/agent/team | Không bắt buộc nếu máy chỉ phục vụ giao diện và điều khiển máy khác qua SSH |
| CLI Codex / Claude / Gemini | Chỉ cài loại agent bạn muốn dùng | Agent cần tài khoản/quyền truy cập phù hợp; shell không cần CLI AI |
| OpenSSH | Khi quản lý máy khác qua SSH | Máy giao diện cần SSH client; máy đích phải có SSH server đang hoạt động |
| Docker | **Không bắt buộc** | Repo hiện chưa có Dockerfile hoặc cấu hình Docker Compose. Luồng bên dưới chạy Node trực tiếp trên host |
| Công cụ biên dịch | Chỉ khi `npm ci` cần build `node-pty` từ source | macOS: Xcode Command Line Tools; Linux: Python 3, make và trình biên dịch C/C++ |

Cài Node/npm theo [hướng dẫn Node.js](https://nodejs.org/en/download/). `npm ci` cài các thư viện trong lockfile, gồm Express, WebSocket, node-pty, xterm và Vite; không cần cài riêng từng thư viện.

**macOS — cài tmux bằng Homebrew:**

```sh
brew install tmux
tmux -V
```

Nếu chưa có Homebrew, xem [brew.sh](https://brew.sh/). Nếu build dependency native báo thiếu compiler, chạy `xcode-select --install`, hoàn tất cài đặt rồi thử lại `npm ci`.

![Chọn macOS và xem lệnh cài tmux](docs/screenshots/04-local-macos.jpg)

**Linux — chọn lệnh đúng với bản phân phối:**

```sh
# Ubuntu / Debian
sudo apt update
sudo apt install -y git tmux

# Fedora
sudo dnf install git tmux

tmux -V
```

![Hướng dẫn tmux cho Ubuntu, Debian và Fedora](docs/screenshots/06-linux-tmux.jpg)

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

![Hướng dẫn Windows qua WSL](docs/screenshots/05-windows-wsl.jpg)

**Giới hạn nền tảng hiện tại:** dịch vụ chạy nền `service:install` chỉ hỗ trợ macOS. Hộp chọn folder/file native trên desktop cũng chỉ hỗ trợ máy chủ macOS. Trình chọn folder qua web có trên thiết bị cảm ứng; desktop Linux/WSL chưa có đầy đủ thao tác chọn folder tương đương. Các trường cho phép nhập đường dẫn vẫn nhận đường dẫn tuyệt đối; các thao tác cấu hình bằng API được mô tả tại [docs/API.md](docs/API.md). Không nên hiểu hướng dẫn WSL là mọi luồng UI đã được kiểm thử trên Windows.

**Cài CLI AI bạn cần trên máy thực thi:**

```sh
# Codex — chọn nếu bạn dùng Codex
npm install -g @openai/codex

# Gemini — chọn nếu bạn dùng Gemini
npm install -g @google/gemini-cli

# Claude Code — bộ cài native cho macOS/Linux/WSL
curl -fsSL https://claude.ai/install.sh | bash
```

Đối chiếu tài liệu của [Codex](https://github.com/openai/codex), [Claude Code](https://code.claude.com/docs/en/setup) và [Gemini CLI](https://github.com/google-gemini/gemini-cli/blob/main/docs/get-started/installation.mdx). Cài CLI không đồng nghĩa đã đăng nhập. Hoàn tất xác thực cho hồ sơ sẽ sử dụng trước khi giao việc. Hướng dẫn cài tmux đầy đủ: [tmux Installing](https://github.com/tmux/tmux/wiki/Installing).

<a id="vi-start"></a>
### 2. Clone repo và chạy tại localhost:4310

```sh
git clone https://github.com/ng14th/agent-harbor.git
cd agent-harbor
npm ci
npm start
```

Mở **http://localhost:4310** trên máy chạy ứng dụng. Lần đầu, tạo tài khoản quản trị với username 3–64 ký tự và mật khẩu 12–256 ký tự. Trang thiết lập ban đầu chỉ chấp nhận truy cập localhost trên máy chạy backend.

![Tạo tài khoản quản trị lần đầu](docs/screenshots/01-first-run.jpg)

Ứng dụng hỗ trợ **English** và **Tiếng Việt**, mặc định là tiếng Anh. Dùng bộ chọn ngôn ngữ ở trang đăng nhập hoặc thanh trên cùng của workspace; lựa chọn được lưu riêng trên trình duyệt này. Tên bạn đặt, prompt, nội dung hội thoại và đầu ra terminal được giữ nguyên ngôn ngữ gốc.

![Giao diện tiếng Anh và bộ chọn ngôn ngữ](docs/screenshots/26-language-english.jpg)

![Giao diện tiếng Việt và bộ chọn ngôn ngữ](docs/screenshots/27-language-vietnamese.jpg)

Bản cài mới bắt đầu với danh sách máy trống. Sau khi đăng nhập, bấm **Thêm máy chủ** hoặc nút **Máy chủ** trên thanh trên cùng.

![Workspace trước khi thêm máy](docs/screenshots/02-empty-workspace.jpg)

`npm start` dùng giao diện đã build nếu có `dist`; nếu chưa có, ứng dụng phục vụ giao diện qua Vite. Bạn có thể build trước khi chạy:

```sh
npm run build
npm start
```

Phát triển: `npm run dev`. Khi đã có `dist`, cần build lại để thấy thay đổi giao diện. Backend thay đổi thì khởi động lại tiến trình/dịch vụ; chỉ tải lại trình duyệt chưa đủ.

<a id="vi-servers"></a>
### 3. Thêm máy hiện tại hoặc máy mới qua SSH

![Hai lựa chọn thêm máy](docs/screenshots/03-server-menu.jpg)

#### Máy hiện tại

1. Mở **Máy chủ → Thêm máy hiện tại**.
2. Chọn macOS, Windows/WSL hoặc Linux để xem hướng dẫn tmux.
3. Cài và kiểm tra `tmux -V` trên máy chạy Agent Harbor.
4. Bấm **Thêm máy hiện tại** trong hộp thoại để đăng ký và chọn máy.

Máy hiện tại là **máy chạy backend**, không phải thiết bị đang mở trình duyệt. Nó không cần thông tin SSH. Bước này không tự cài CLI, không clone project và không tạo tài khoản AI mới.

![Lưu ý trước khi thêm máy hiện tại](docs/screenshots/04-local-macos.jpg)

#### Máy SSH

Trên **máy đích**, chuẩn bị Node.js ≥22.13, npm, tmux, CLI AI cần dùng và SSH server. Sau đó:

```sh
git clone https://github.com/ng14th/agent-harbor.git ~/agent-harbor
cd ~/agent-harbor
npm ci
```

Trên **máy chạy giao diện**, kết nối thử và kiểm tra fingerprint với quản trị viên máy đích trước khi chấp nhận vào `known_hosts`:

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
| File private key | Đường dẫn trên **máy chạy giao diện**, không phải file trên máy đích |
| Proxy | Theo SSH config, SOCKS5, HTTP CONNECT hoặc SSH Jump Host |
| Folder Agent Harbor | Ví dụ `~/agent-harbor`, đúng repo trên máy đích |

![Lưu ý môi trường và thông tin máy SSH](docs/screenshots/07a-ssh-prerequisites.jpg)

![Các trường xác thực, proxy và đường dẫn repo của máy SSH](docs/screenshots/07-ssh-configuration.jpg)

Bấm **Lưu cấu hình**, sau đó **Kiểm tra** và chọn máy. Ứng dụng chạy worker bằng SSH stdio; không cần `npm start`, mở cổng web public hay cài dịch vụ web riêng trên máy đích. Tự động cài Node/tmux/clone repo qua SSH hiện chưa được triển khai. Với Windows, SSH phải vào môi trường Linux/WSL.

Mỗi máy giữ riêng tài khoản, team, file và terminal. Chuyển máy không sao chép dữ liệu giữa các máy. **Gỡ máy** bỏ đăng ký và thông tin SSH đã lưu; không xóa workspace hay dừng terminal. Thêm lại máy hiện tại sẽ thấy lại dữ liệu của máy đó.

<a id="vi-agents"></a>
### 4. Thêm tài khoản agent

Sau khi chọn máy, mở **Tài khoản agents**. Các mục **Mặc định trên Mac/máy chủ** đại diện cho hồ sơ CLI có sẵn của hệ điều hành. Chúng được liệt kê tự động; không có nghĩa ứng dụng đã cài agent hoặc đăng ký thuê bao giúp bạn.

![Hồ sơ agent riêng và các bản clone trong team](docs/screenshots/08-agent-accounts.jpg)

1. Bấm **Thêm tài khoản**.
2. Chọn **Codex**, **Claude** hoặc **Gemini**.
3. Chọn **Cá nhân · folder riêng**, đặt tên dễ nhận biết và chọn/tạo một folder hồ sơ trống.
4. Chọn cách kết nối, lưu hồ sơ và hoàn tất xác thực.

| Cách kết nối trong UI | Cách dùng |
| --- | --- |
| CLI · đăng nhập tài khoản | Tạo hồ sơ, lấy lệnh login dành cho hồ sơ đó rồi chạy trên máy thực thi; hoặc dùng nút Đăng nhập khi khả dụng |
| CLI · nhập file cấu hình | Codex: nhập `config.toml`, `auth.json` và/hoặc file model catalog; Claude: nhập `settings.json`. Gemini hiện không có lựa chọn nhập JSON này |
| CLI · cài bằng lệnh | Dán lệnh cài CLI phù hợp; ứng dụng mở terminal cài đặt trong môi trường hồ sơ riêng để theo dõi kết quả |
| Dùng chung · folder gốc trên máy chủ | Dùng mục mặc định của provider; đăng nhập/đăng xuất có thể ảnh hưởng CLI ngoài Agent Harbor dùng cùng hồ sơ |

![Form thêm hồ sơ agent](docs/screenshots/09-add-agent.jpg)

![Nhập cấu hình CLI vào hồ sơ riêng](docs/screenshots/10-agent-config-import.jpg)

Dùng **Kiểm tra** để cập nhật trạng thái. Đăng nhập của web và đăng nhập CLI là hai thứ riêng biệt. Nếu dùng nhiều tài khoản AI, tạo các hồ sơ cá nhân khác nhau. Tránh sửa/xóa cấu hình khi hồ sơ hoặc clone của nó đang được một phiên sử dụng. Backend còn có các chế độ API trực tiếp; form thêm tài khoản hiện tại tập trung vào ba luồng CLI ở trên, không có mục tạo API trực tiếp riêng trong UI.

<a id="vi-sessions"></a>
### 5. Mở phiên làm việc với agent hoặc shell

#### Phiên agent

1. Mở **Terminals**, bấm nút **+ / Tạo terminal** ở danh sách phiên.
2. Chọn Codex/Claude/Gemini và tài khoản **agent gốc**.
3. Đặt tên phiên, nhập hoặc chọn thư mục project trên **máy đang chọn**.
4. Bấm **Tạo & mở terminal**, hoàn tất onboarding của CLI nếu có rồi nhập nhiệm vụ.

![Tạo terminal và chọn tài khoản/project](docs/screenshots/11-create-session.jpg)

Ví dụ nhiệm vụ: “Đọc README và app.js, giải thích cấu trúc rồi đề xuất một kiểm thử nhỏ. Chưa sửa file.”

![Làm việc trong một phiên agent — phản hồi demo](docs/screenshots/13-agent-session.jpg)

Ô nhập đồng bộ với terminal: **Enter** gửi, **Shift + Enter** xuống dòng. Dùng **Phím điều khiển** để gửi Esc/Tab/phím mũi tên/Ctrl+C. Bật **Tương tác trực tiếp** khi cần điều khiển giao diện CLI và ô nhập đang trống. Nút thêm ảnh/tệp xuất hiện ở các phiên agent hỗ trợ; xem kết quả và ảnh trong đúng phiên.

#### Phiên shell

Trong cùng form tạo terminal, chọn **Shell**, đặt tên và chọn project. Shell dùng quyền của user chạy backend/SSH; không cần tài khoản AI. Có thể chạy `git status`, script của project hoặc lệnh kiểm thử tại đây.

![Phiên shell trong project](docs/screenshots/12-shell-session.jpg)

Đóng tab hoặc đổi máy chỉ ngắt phần xem; phiên tmux tiếp tục chạy. **Dừng phiên** kết thúc tiến trình; **Xóa phiên** xóa bản ghi terminal đã dừng. Restart/tắt máy hoặc hệ điều hành đóng các tiến trình sẽ không giữ được tiến trình sống. Danh sách tiến trình ngoài workspace chỉ để xem; không thể gắn lại PTY của một terminal desktop/SSH bất kỳ.

<a id="vi-teams"></a>
### 6. Tạo team và cấu hình agent

Trước tiên, tạo và đăng nhập ít nhất **hai hồ sơ agent**. Team có thể dùng các tài khoản cùng provider hoặc phối hợp Codex, Claude và Gemini.

1. Mở **Agent Teams → Tạo team mới** (biểu tượng thêm team).
2. Đặt tên team và chọn/tạo **folder trống trên máy đang chọn**.
3. Chọn **2–6 tài khoản** rồi bấm **Tạo team**.
4. Chọn team vừa tạo trong dropdown; mở tab **Cấu hình team & agent** để chỉnh thành viên.

![Đặt tên và chọn folder cho team mới](docs/screenshots/14a-create-team-details.jpg)

![Chọn tài khoản để tạo team](docs/screenshots/14-create-team.jpg)

Team tạo bản sao cấu hình và xác thực file trong các hồ sơ riêng cho thành viên. Hồ sơ nguồn dùng Keychain hoặc không có xác thực file có thể cần đăng nhập riêng cho bản sao. Cấu trúc cơ bản:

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

- **Chỉnh sửa agent:** tên hiển thị, model, effort, nội dung `agent.md` và quyền. Ví dụ Planner điều phối, Developer thực hiện, Reviewer kiểm tra.
- **Skills:** thêm các thư mục skills, rồi bấm **Áp dụng skills cho tất cả agents**.
- **Thư mục dùng chung:** chọn provider và nguồn Codex/Claude/Gemini tương ứng, rồi áp dụng cho các agent cùng loại. Không dùng tính năng này để chia sẻ file đăng nhập.
- **Quyền:** Mặc định giữ chính sách CLI; Full access mở rộng quyền công cụ; Ask leader chuyển yêu cầu phê duyệt cho trưởng nhóm. Chỉ bật quyền phù hợp với công việc.

![Skills, nguồn dùng chung và thành viên team](docs/screenshots/15-team-settings.jpg)

![Chỉnh model, effort, quyền và agent.md](docs/screenshots/16-edit-agent.jpg)

Chọn model mà tài khoản hỗ trợ. Codex đọc catalog theo hồ sơ; Claude/Gemini nhận tên model/alias phù hợp. Thay đổi thư viện agent/model/skills áp dụng khi tạo phiên mới; phiên đang chạy giữ cấu hình đã chụp, trừ các thay đổi được lưu qua **Cấu hình phiên**.

**Thêm thành viên vào team có sẵn:** mở **Cấu hình team & agent → Thêm agents**, chọn tài khoản chưa có trong team và xác nhận. Giới hạn team được tạo là sáu thành viên. Tạo phiên mới để sử dụng thành viên vừa thêm.

![Bổ sung agent vào team](docs/screenshots/21-add-team-agent.jpg)

**Gỡ khỏi team** cần đọc kỹ hộp xác nhận: với clone do team tạo, thao tác hiện tại xóa vĩnh viễn folder clone; tài khoản nguồn và lịch sử được giữ. Với hồ sơ nguồn chỉ được liên kết, thao tác gỡ liên kết. **Xóa team** bỏ team khỏi danh sách và lưu trữ các clone, giữ folder/lịch sử; dừng các phiên liên quan trước khi xóa. Ảnh [cấu hình team](docs/screenshots/15-team-settings.jpg) cho thấy vị trí các thao tác này.

<a id="vi-team-work"></a>
### 7. Giao việc và làm việc tiếp với team

1. Chọn team, mở tab **Phiên làm việc** và bấm **Tạo phiên / +**.
2. Đặt tên phiên và chọn folder project cần làm việc.
3. Chọn 2–6 thành viên và **Trưởng nhóm**.
4. Điền **Prompt điều phối chung** và **Nhiệm vụ của team**.
5. Bấm **Bắt đầu team**.

![Đặt tên phiên, project và thành viên tham gia](docs/screenshots/17a-team-participants.jpg)

![Cấu hình trưởng nhóm, prompt điều phối và nhiệm vụ](docs/screenshots/17-create-team-session.jpg)

Ví dụ prompt điều phối: “Trưởng nhóm phân tích yêu cầu, chia việc theo vai trò, chờ phản hồi, yêu cầu sửa nếu cần và tổng hợp kết quả kèm các kiểm tra đã chạy.” Ví dụ nhiệm vụ: “Đọc app.js, đề xuất kiểm thử cho greeting và báo cáo; chưa thay đổi mã nguồn.”

Trưởng nhóm có thể giao việc cho nhiều thành viên chạy song song, nhận phản hồi rồi điều phối vòng tiếp theo. Mỗi thành viên giữ phiên CLI riêng trong phiên team. Một yêu cầu có tối đa 12 vòng phân công và lượt tổng hợp cuối; không đồng nghĩa có thể chạy vô hạn.

**Đọc kết quả và gửi tiếp:** chọn phiên ở cột trái; chọn câu hỏi để quay về lượt cũ. Mở phần trao đổi thu gọn để xem thông điệp giữa các agent. Kết quả hỗ trợ Markdown, bảng và khối mã. Nhập yêu cầu tiếp theo ở cuối: Enter gửi, Shift + Enter xuống dòng. Có thể soạn nháp trong lúc team làm việc; gửi sau khi lượt hiện tại kết thúc.

![Hội thoại team với kết quả Markdown và ô gửi tiếp](docs/screenshots/18-team-conversation.jpg)

**Tạm dừng / Tiếp tục:** tạm dừng ở ranh giới lượt agent, không bảo đảm hủy ngay lệnh đang chạy. **Cấu hình phiên:** khi phiên cho phép, sửa tên, project, thành viên, trưởng nhóm hoặc prompt; thay đổi áp dụng từ yêu cầu tiếp theo, giữ lịch sử. **Kết thúc phiên:** dừng công việc và giữ hội thoại đã lưu. **Mở terminal team:** xem tiến trình runner trực tiếp.

![Sửa cấu hình một phiên team có sẵn](docs/screenshots/22-team-session-settings.jpg)

Tùy chọn leader có **full access + sudo** chỉ dùng khi thật sự cần quyền quản trị. Mật khẩu được xác thực trên máy thực thi, giữ trong bộ nhớ và hết hiệu lực khi kết thúc/restart dịch vụ; worker chuyển việc đặc quyền lên leader. Repo có script thiết lập sudo dành cho quản trị viên; đây không phải bước bắt buộc của quickstart.

**Xem luồng agent:** bấm **Luồng agent** hoặc tab **Luồng Agent · điều phối realtime**. Chọn node/thông điệp để xem agent nào nhận việc, trạng thái, PID, session/thread và nội dung trao đổi. Đây là thông điệp phối hợp được chia sẻ, không phải suy nghĩ nội bộ của model.

![Sơ đồ trưởng nhóm, Team Runner và các thành viên](docs/screenshots/19-team-flow.jpg)

<a id="vi-usage"></a>
### 8. Usage, quota và chi phí

Trong **Agent Teams → Usage**, bấm **Làm mới usage**. Dữ liệu được gắn với tài khoản nguồn của agent và có thể bao gồm hoạt động ngoài team. Các clone dùng chung tài khoản có thể dùng chung quota; **không cộng các phần trăm quota** để suy ra quota team. Không có số liệu sẽ hiển thị chưa có dữ liệu, không coi là 0.

![Usage theo từng tài khoản nguồn — số liệu demo](docs/screenshots/20-team-usage.jpg)

Trong quản lý tài khoản, dùng **Kiểm tra** để đọc trạng thái; quota Codex có thể được cập nhật qua nguồn hỗ trợ. Chi phí API/ngân sách nhập tay là số liệu do người dùng cung cấp, không phải hóa đơn tự động của nhà cung cấp. Nhóm tài khoản gốc và clone được minh họa ở [màn hình tài khoản](docs/screenshots/08-agent-accounts.jpg).

<a id="vi-operations"></a>
### 9. Vận hành, dữ liệu và khắc phục lỗi

**Chạy nền trên macOS:**

```sh
npm run build
VPN_ADDRESS='' npm run service:install

# Trạng thái / restart dịch vụ sau khi đổi backend hoặc build
launchctl print gui/$(id -u)/vn.lab14.terminal-monitor
launchctl kickstart -k gui/$(id -u)/vn.lab14.terminal-monitor

# Gỡ dịch vụ web; không tự dừng các phiên tmux
npm run service:uninstall
```

LaunchAgent chạy khi user macOS đăng nhập. Máy ngủ, đăng xuất, reboot hoặc tắt máy có thể ngắt truy cập/tiến trình. Cài với `VPN_ADDRESS=''` chọn localhost; chế độ VPN/TLS có yêu cầu riêng và không cần cho người mới clone repo.

| Dữ liệu | Vị trí / hành vi |
| --- | --- |
| Database, đăng ký máy, phiên, log, ảnh tạm | `~/.local/share/terminal-monitor/` mặc định; có thể đổi bằng `DATA_DIR` |
| Hồ sơ agent cá nhân / team | Có thể nằm trong folder bạn chọn ngoài thư mục dữ liệu |
| Hồ sơ mặc định | Cấu hình CLI cá nhân trên máy; thay đổi tại đây ảnh hưởng ứng dụng dùng chung |
| Mật khẩu quản trị / token web | Lưu dưới dạng băm; đăng nhập web có thời hạn |
| API key và mật khẩu SSH đã lưu | File riêng được giới hạn quyền; quyền file không thay thế mã hóa ổ đĩa |
| Project làm việc | File nằm trên máy thực thi, không được sao chép về máy xem web tự động |

Không commit auth file, token, private key, database hoặc folder dữ liệu vào Git. Mặc định ứng dụng chỉ bind `127.0.0.1:4310`; `localhost` trên máy khác không trỏ đến máy chủ của bạn. Truy cập từ xa cần tự cấu hình mạng, Host/Origin, TLS và giới hạn client; đổi `HOST` riêng lẻ không tạo thành cấu hình triển khai đầy đủ. Script dịch vụ VPN hiện có các giá trị riêng của deployment trong `scripts/service.js`; cần rà soát trước khi dùng ở tổ chức khác.

| Triệu chứng | Kiểm tra / xử lý |
| --- | --- |
| Không mở được localhost:4310 | Kiểm tra tiến trình `npm start`, phiên bản Node và port đang bị chiếm |
| Máy hiện tại xuất hiện nhưng chưa chạy được phiên | Cài tmux và CLI cần dùng trên chính máy thực thi; hoàn tất đăng nhập CLI |
| Có agent mặc định ngay sau thêm máy | Đây là tham chiếu hồ sơ CLI hệ thống; thêm hồ sơ riêng nếu muốn tách tài khoản |
| Gỡ máy bị từ chối dù có nút mới | Restart backend/dịch vụ để đồng bộ với bản giao diện mới |
| SSH không kết nối | Thử `ssh` từ máy giao diện; kiểm tra known_hosts, user/port/key, PATH của Node, tmux, dependency và đường dẫn repo |
| Không thấy thay đổi giao diện | Build lại `dist`, restart nếu cần rồi tải lại trình duyệt |
| Hộp chọn folder không mở | macOS: kiểm tra phiên đăng nhập và quyền Automation/Finder; Linux/WSL: xem giới hạn nền tảng ở phần môi trường |
| Quota trống hoặc CLI chưa xác định trạng thái | Kiểm tra provider/tài khoản; không suy ra có quyền dùng model chỉ từ việc tạo hồ sơ |

Các màn hình để đối chiếu: [thiết lập](docs/screenshots/01-first-run.jpg), [máy SSH](docs/screenshots/07-ssh-configuration.jpg), [hồ sơ agent](docs/screenshots/08-agent-accounts.jpg), [usage](docs/screenshots/20-team-usage.jpg).

Kiểm tra dành cho người phát triển: `npm test`, `npm run build`. Chi tiết API và kiểm chứng: [docs/API.md](docs/API.md), [docs/VERIFICATION.md](docs/VERIFICATION.md).
