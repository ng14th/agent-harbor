# Agent Harbor

**Không gian làm việc trên trình duyệt cho coding agent, shell và các nhóm agent.**

[English](README.md) · **Tiếng Việt**

![Agent Harbor — hội thoại team minh họa](docs/screenshots/vi/18-team-conversation.jpg)

> **Về ảnh minh họa:** Ảnh được chụp từ ứng dụng với dữ liệu demo riêng. Phản hồi agent, trạng thái tài khoản, model và quota là dữ liệu mô phỏng để minh họa; không gọi dịch vụ AI thật. Ảnh trong hướng dẫn này dùng giao diện và nội dung demo tiếng Việt. Đường dẫn và cổng trong ảnh thuộc môi trường demo. Ứng dụng hiện hỗ trợ cả tiếng Anh và tiếng Việt, mặc định là tiếng Anh. Địa chỉ khởi động thông thường là **http://localhost:4310**.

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
| Quản lý nhiều máy | Thêm máy hiện tại hoặc máy SSH, chuyển máy trên thanh trên cùng | [Chọn máy](docs/screenshots/vi/03-server-menu.jpg) |
| Quản lý hồ sơ agent | Thêm hồ sơ Codex, Claude hoặc Gemini; dùng riêng hoặc dùng hồ sơ CLI mặc định | [Tài khoản](docs/screenshots/vi/08-agent-accounts.jpg) |
| Terminal agent | Chọn agent, tài khoản và thư mục project để mở phiên | [Phiên agent](docs/screenshots/vi/13-agent-session.jpg) |
| Shell | Mở shell trên máy đang chọn để chạy lệnh trong project | [Phiên shell](docs/screenshots/vi/12-shell-session.jpg) |
| Team nhiều agent | Tạo team 2–6 thành viên, giao vai trò và chọn trưởng nhóm cho từng phiên | [Tạo team](docs/screenshots/vi/14-create-team.jpg) |
| Hội thoại team | Giao nhiệm vụ, xem kết quả Markdown và gửi yêu cầu tiếp theo | [Hội thoại](docs/screenshots/vi/18-team-conversation.jpg) |
| Sơ đồ điều phối | Xem trưởng nhóm giao việc, các thành viên phản hồi và trạng thái kết nối | [Luồng agent](docs/screenshots/vi/19-team-flow.jpg) |
| Cấu hình team | Sửa vai trò, model, effort, quyền, skills và nguồn tài nguyên dùng chung | [Cấu hình](docs/screenshots/vi/15-team-settings.jpg) |
| Usage | Xem quota/token theo tài khoản nguồn; hiển thị nguồn và thời điểm đo | [Usage](docs/screenshots/vi/20-team-usage.jpg) |

<a id="vi-requirements"></a>
### 1. Thư viện và môi trường cần cài

Cách chạy khuyến nghị là Docker Compose. Trên máy của bạn, cài **Git**, **Docker Desktop** (macOS/Windows) hoặc **Docker Engine** (Linux), cùng **plugin Docker Compose**. Mở Docker trước khi chạy ứng dụng. Kiểm tra:

```sh
git --version
docker version
docker compose version
```

Xem [cài Docker Desktop](https://docs.docker.com/desktop/) hoặc [cài Docker Engine](https://docs.docker.com/engine/install/). [Dockerfile](Dockerfile) đóng gói giao diện và dependency; [compose.yaml](compose.yaml) chạy ứng dụng.

| Thành phần | Khi chạy bằng Docker | Trên máy SSH thực thi |
| --- | --- | --- |
| Node.js / npm | Đã có trong image; không cần cài Node trên máy chủ Docker | Cần Node.js ≥22.13 và npm trên máy đích |
| tmux | Đã có trong image | Cài trên từng máy SSH chạy terminal/team |
| Git, SSH client, Bash, curl, công cụ xem tiến trình | Đã có trong image | Cài công cụ cần dùng; máy SSH cần SSH server hoạt động |
| CLI Codex / Claude / Gemini | Cài loại cần dùng trong container; image chưa cài sẵn CLI AI | Cài và đăng nhập provider trên máy SSH |
| Công cụ biên dịch native | Dùng khi build image; máy chủ Docker không cần cài riêng | Chỉ cần nếu dependency native phải build khi cài repo trên máy SSH |

**Máy chạy giao diện** là container đang hoạt động. **Máy thực thi** có thể là container Linux đó hoặc máy được kết nối qua SSH. Docker không tự chia sẻ thư mục máy chủ, đăng nhập macOS Keychain, hồ sơ CLI của máy chủ hay Docker socket cho ứng dụng.

Các lệnh cài tmux bên dưới dành cho **máy SSH bên ngoài hoặc cách cài native tùy chọn**. Không cần chạy chúng trên máy của bạn chỉ để khởi động Compose.

**macOS — cài tmux bằng Homebrew:**

```sh
brew install tmux
tmux -V
```

Nếu chưa có Homebrew, xem [brew.sh](https://brew.sh/). Nếu build dependency native báo thiếu compiler, chạy `xcode-select --install`, hoàn tất cài đặt rồi thử lại `npm ci`.

![Chọn macOS và xem lệnh cài tmux](docs/screenshots/vi/04-local-macos.jpg)

**Linux — chọn lệnh đúng với bản phân phối:**

```sh
# Ubuntu / Debian
sudo apt update
sudo apt install -y git tmux

# Fedora
sudo dnf install git tmux

tmux -V
```

![Hướng dẫn tmux cho Ubuntu, Debian và Fedora](docs/screenshots/vi/06-linux-tmux.jpg)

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

![Hướng dẫn Windows qua WSL](docs/screenshots/vi/05-windows-wsl.jpg)

**Chọn thư mục:** Docker/Linux dùng bộ duyệt thư mục trên web; bản cài native trên macOS có thể dùng Finder. Hộp chọn file native vẫn cần máy chủ macOS, nên nhập đường dẫn file trong container/máy SSH vào ô đường dẫn khi cần. Đường dẫn luôn thuộc máy thực thi đang chọn. LaunchAgent `service:install` chỉ dành cho macOS và không được dùng khi chạy Compose.

**Cài CLI AI bạn cần bên trong container đang chạy.** Thư mục npm có quyền ghi và các CLI được lưu trong volume bền vững tại `/home/node`:

```sh
# Codex
docker compose exec app npm install -g @openai/codex

# Gemini
docker compose exec app npm install -g @google/gemini-cli

# Bộ cài native Claude Code
docker compose exec app bash -lc 'curl -fsSL https://claude.ai/install.sh | bash'
```

Bạn cũng có thể dùng **Tài khoản agents → Thêm tài khoản → CLI · cài bằng lệnh** để cài vào hồ sơ riêng. Với máy SSH, chạy lệnh cài của provider trên chính máy đó, không dùng tiền tố `docker compose exec app`.

Đối chiếu tài liệu của [Codex](https://github.com/openai/codex), [Claude Code](https://code.claude.com/docs/en/setup) và [Gemini CLI](https://github.com/google-gemini/gemini-cli/blob/main/docs/get-started/installation.mdx). Cài CLI không đồng nghĩa đã đăng nhập. Hoàn tất xác thực cho hồ sơ sẽ sử dụng trước khi giao việc. Hướng dẫn cài tmux đầy đủ: [tmux Installing](https://github.com/tmux/tmux/wiki/Installing).

<a id="vi-start"></a>
### 2. Clone repo và chạy bằng Docker tại localhost:4310

```sh
git clone https://github.com/ng14th/agent-harbor.git
cd agent-harbor
docker compose up -d --build
docker compose ps
```

Docker build giao diện, cài dependency và chạy ứng dụng nền. Cổng web được công bố trên **127.0.0.1:4310** của máy bạn.

Mở **http://localhost:4310** trên máy chạy ứng dụng. Lần đầu, tạo tài khoản quản trị với username 3–64 ký tự và mật khẩu 12–256 ký tự. Compose bật chế độ thiết lập cục bộ cho Docker với cổng chỉ công bố qua loopback; kiểm tra Host/Origin và đăng nhập vẫn được giữ. Giữ cấu hình cổng Compose tại `127.0.0.1` khi sử dụng chế độ này.

![Tạo tài khoản quản trị lần đầu](docs/screenshots/vi/01-first-run.jpg)

Ứng dụng hỗ trợ **English** và **Tiếng Việt**, mặc định là tiếng Anh. Dùng bộ chọn ngôn ngữ ở trang đăng nhập hoặc thanh trên cùng của workspace; lựa chọn được lưu riêng trên trình duyệt này. Tên bạn đặt, prompt, nội dung hội thoại và đầu ra terminal được giữ nguyên ngôn ngữ gốc.

![Giao diện tiếng Việt và bộ chọn ngôn ngữ](docs/screenshots/vi/27-language-vietnamese.jpg)

Bản cài mới bắt đầu với danh sách máy trống. Sau khi đăng nhập, bấm **Thêm máy chủ** hoặc nút **Máy chủ** trên thanh trên cùng.

![Workspace trước khi thêm máy](docs/screenshots/vi/02-empty-workspace.jpg)

Theo dõi log hoặc build lại sau khi cập nhật repo:

```sh
docker compose logs -f app
git pull
docker compose up -d --build
```

Nếu tiến trình `npm start` hoặc LaunchAgent macOS cũ đang dùng cổng 4310, dừng nó trước khi chạy Compose. Với LaunchAgent đã cài, chạy `npm run service:uninstall` trong bản checkout native cũ; lệnh này gỡ dịch vụ web nhưng không xóa dữ liệu. Compose không tự nhập dữ liệu native hoặc các tiến trình tmux đang chạy.

<details>
<summary>Tùy chọn: phát triển trực tiếp bằng Node, không dùng Docker</summary>

Cài Node.js ≥22.13, npm, tmux và công cụ build dependency native nếu cần, rồi chạy:

```sh
npm ci
npm run dev
```

Để chạy bản native đã build, dùng `npm run build` rồi `npm start`. Nếu đã có `dist`, ứng dụng ưu tiên bản build đó thay vì giao diện phát triển của Vite.

</details>

<a id="vi-servers"></a>
### 3. Thêm máy hiện tại hoặc máy mới qua SSH

![Hai lựa chọn thêm máy](docs/screenshots/vi/03-server-menu.jpg)

#### Máy hiện tại

1. Mở **Máy chủ → Thêm máy hiện tại**.
2. Chọn macOS, Windows/WSL hoặc Linux để xem hướng dẫn tmux.
3. Container đã có tmux; kiểm tra bằng `docker compose exec app tmux -V`. Chỉ cần tự cài tmux trên máy thực thi bên ngoài.
4. Bấm **Thêm máy hiện tại** trong hộp thoại để đăng ký và chọn máy.

Khi chạy Compose, “Máy hiện tại” là **container Linux**, không phải máy Mac/Windows hoặc thiết bị mở trình duyệt. Image đã cài Node/npm và tmux; bạn cần cài CLI AI và xác thực provider riêng. Dùng `/home/node/workspaces` để lưu project bền vững, hoặc chủ động mount những thư mục project trên máy chủ muốn chia sẻ. Container hiện tại không cần thông tin SSH. Bước đăng ký máy không tự clone project hay tạo tài khoản AI.

![Lưu ý trước khi thêm máy hiện tại](docs/screenshots/vi/04-local-macos.jpg)

#### Máy SSH

Trên **máy đích**, chuẩn bị Node.js ≥22.13, npm, tmux, CLI AI cần dùng và SSH server. Sau đó:

```sh
git clone https://github.com/ng14th/agent-harbor.git ~/agent-harbor
cd ~/agent-harbor
npm ci
```

Từ **container**, kết nối thử và kiểm tra fingerprint với quản trị viên máy đích trước khi chấp nhận vào `known_hosts`. SSH config, key và `known_hosts` nằm trong `/home/node/.ssh` của container, không phải tài khoản trên máy chủ Docker:

```sh
docker compose exec app ssh developer@server.example.com
```

Trong **Máy chủ → Thêm máy chủ SSH**, nhập:

| Trường | Ví dụ / ý nghĩa |
| --- | --- |
| Tên máy chủ | `Linux build server` |
| Host / SSH alias | IP, hostname hoặc alias trong `~/.ssh/config` |
| Username / Port | User SSH và port; để trống để dùng SSH config khi phù hợp |
| Xác thực | SSH key/ssh-agent hoặc mật khẩu |
| File private key | Đường dẫn **trong container**, ví dụ `/home/node/.ssh/id_ed25519`, không phải đường dẫn trên máy Mac/Windows |
| Proxy | Theo SSH config, SOCKS5, HTTP CONNECT hoặc SSH Jump Host |
| Folder Agent Harbor | Ví dụ `~/agent-harbor`, đúng repo trên máy đích |

![Lưu ý môi trường và thông tin máy SSH](docs/screenshots/vi/07a-ssh-prerequisites.jpg)

![Các trường xác thực, proxy và đường dẫn repo của máy SSH](docs/screenshots/vi/07-ssh-configuration.jpg)

Để quản lý máy Mac từ Docker Desktop, có thể dùng `host.docker.internal` làm host SSH sau khi bạn cấu hình Remote Login và xác thực SSH trên Mac. Agent Harbor không tự bật Remote Login.

Bấm **Lưu cấu hình**, sau đó **Kiểm tra** và chọn máy. Ứng dụng chạy worker bằng SSH stdio; không cần `npm start`, mở cổng web public hay cài dịch vụ web riêng trên máy đích. Tự động cài Node/tmux/clone repo qua SSH hiện chưa được triển khai. Với Windows, SSH phải vào môi trường Linux/WSL.

Mỗi máy giữ riêng tài khoản, team, file và terminal. Chuyển máy không sao chép dữ liệu giữa các máy. **Gỡ máy** bỏ đăng ký và thông tin SSH đã lưu; không xóa workspace hay dừng terminal. Thêm lại máy hiện tại sẽ thấy lại dữ liệu của máy đó.

<a id="vi-agents"></a>
### 4. Thêm tài khoản agent

Sau khi chọn máy, mở **Tài khoản agents**. Các mục **Mặc định trên Mac/máy chủ** đại diện cho hồ sơ CLI có sẵn của hệ điều hành. Chúng được liệt kê tự động; không có nghĩa ứng dụng đã cài agent hoặc đăng ký thuê bao giúp bạn.

![Hồ sơ agent riêng và các bản clone trong team](docs/screenshots/vi/08-agent-accounts.jpg)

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

![Form thêm hồ sơ agent](docs/screenshots/vi/09-add-agent.jpg)

![Nhập cấu hình CLI vào hồ sơ riêng](docs/screenshots/vi/10-agent-config-import.jpg)

Dùng **Kiểm tra** để cập nhật trạng thái. Đăng nhập của web và đăng nhập CLI là hai thứ riêng biệt. Nếu dùng nhiều tài khoản AI, tạo các hồ sơ cá nhân khác nhau. Tránh sửa/xóa cấu hình khi hồ sơ hoặc clone của nó đang được một phiên sử dụng. Backend còn có các chế độ API trực tiếp; form thêm tài khoản hiện tại tập trung vào ba luồng CLI ở trên, không có mục tạo API trực tiếp riêng trong UI.

<a id="vi-sessions"></a>
### 5. Mở phiên làm việc với agent hoặc shell

#### Phiên agent

1. Mở **Terminals**, bấm nút **+ / Tạo terminal** ở danh sách phiên.
2. Chọn Codex/Claude/Gemini và tài khoản **agent gốc**.
3. Đặt tên phiên, nhập hoặc chọn thư mục project trên **máy đang chọn**.
4. Bấm **Tạo & mở terminal**, hoàn tất onboarding của CLI nếu có rồi nhập nhiệm vụ.

![Tạo terminal và chọn tài khoản/project](docs/screenshots/vi/11-create-session.jpg)

Ví dụ nhiệm vụ: “Đọc README và app.js, giải thích cấu trúc rồi đề xuất một kiểm thử nhỏ. Chưa sửa file.”

![Làm việc trong một phiên agent — phản hồi demo](docs/screenshots/vi/13-agent-session.jpg)

Ô nhập đồng bộ với terminal: **Enter** gửi, **Shift + Enter** xuống dòng. Dùng **Phím điều khiển** để gửi Esc/Tab/phím mũi tên/Ctrl+C. Bật **Tương tác trực tiếp** khi cần điều khiển giao diện CLI và ô nhập đang trống. Nút thêm ảnh/tệp xuất hiện ở các phiên agent hỗ trợ; xem kết quả và ảnh trong đúng phiên.

#### Phiên shell

Trong cùng form tạo terminal, chọn **Shell**, đặt tên và chọn project. Shell dùng quyền của user chạy backend/SSH; không cần tài khoản AI. Có thể chạy `git status`, script của project hoặc lệnh kiểm thử tại đây.

![Phiên shell trong project](docs/screenshots/vi/12-shell-session.jpg)

Đóng tab hoặc đổi máy chỉ ngắt phần xem; phiên tmux tiếp tục chạy. **Dừng phiên** kết thúc tiến trình; **Xóa phiên** xóa bản ghi terminal đã dừng. Restart/tắt máy hoặc hệ điều hành đóng các tiến trình sẽ không giữ được tiến trình sống. Danh sách tiến trình ngoài workspace chỉ để xem; không thể gắn lại PTY của một terminal desktop/SSH bất kỳ.

<a id="vi-teams"></a>
### 6. Tạo team và cấu hình agent

Trước tiên, tạo và đăng nhập ít nhất **hai hồ sơ agent**. Team có thể dùng các tài khoản cùng provider hoặc phối hợp Codex, Claude và Gemini.

1. Mở **Agent Teams → Tạo team mới** (biểu tượng thêm team).
2. Đặt tên team và chọn/tạo **folder trống trên máy đang chọn**.
3. Chọn **2–6 tài khoản** rồi bấm **Tạo team**.
4. Chọn team vừa tạo trong dropdown; mở tab **Cấu hình team & agent** để chỉnh thành viên.

![Đặt tên và chọn folder cho team mới](docs/screenshots/vi/14a-create-team-details.jpg)

![Chọn tài khoản để tạo team](docs/screenshots/vi/14-create-team.jpg)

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

![Skills, nguồn dùng chung và thành viên team](docs/screenshots/vi/15-team-settings.jpg)

![Chỉnh model, effort, quyền và agent.md](docs/screenshots/vi/16-edit-agent.jpg)

Chọn model mà tài khoản hỗ trợ. Codex đọc catalog theo hồ sơ; Claude/Gemini nhận tên model/alias phù hợp. Thay đổi thư viện agent/model/skills áp dụng khi tạo phiên mới; phiên đang chạy giữ cấu hình đã chụp, trừ các thay đổi được lưu qua **Cấu hình phiên**.

**Thêm thành viên vào team có sẵn:** mở **Cấu hình team & agent → Thêm agents**, chọn tài khoản chưa có trong team và xác nhận. Giới hạn team được tạo là sáu thành viên. Tạo phiên mới để sử dụng thành viên vừa thêm.

![Bổ sung agent vào team](docs/screenshots/vi/21-add-team-agent.jpg)

**Gỡ khỏi team** cần đọc kỹ hộp xác nhận: với clone do team tạo, thao tác hiện tại xóa vĩnh viễn folder clone; tài khoản nguồn và lịch sử được giữ. Với hồ sơ nguồn chỉ được liên kết, thao tác gỡ liên kết. **Xóa team** bỏ team khỏi danh sách và lưu trữ các clone, giữ folder/lịch sử; dừng các phiên liên quan trước khi xóa. Ảnh [cấu hình team](docs/screenshots/vi/15-team-settings.jpg) cho thấy vị trí các thao tác này.

<a id="vi-team-work"></a>
### 7. Giao việc và làm việc tiếp với team

1. Chọn team, mở tab **Phiên làm việc** và bấm **Tạo phiên / +**.
2. Đặt tên phiên và chọn folder project cần làm việc.
3. Chọn 2–6 thành viên và **Trưởng nhóm**.
4. Điền **Prompt điều phối chung** và **Nhiệm vụ của team**.
5. Bấm **Bắt đầu team**.

![Đặt tên phiên, project và thành viên tham gia](docs/screenshots/vi/17a-team-participants.jpg)

![Cấu hình trưởng nhóm, prompt điều phối và nhiệm vụ](docs/screenshots/vi/17-create-team-session.jpg)

Ví dụ prompt điều phối: “Trưởng nhóm phân tích yêu cầu, chia việc theo vai trò, chờ phản hồi, yêu cầu sửa nếu cần và tổng hợp kết quả kèm các kiểm tra đã chạy.” Ví dụ nhiệm vụ: “Đọc app.js, đề xuất kiểm thử cho greeting và báo cáo; chưa thay đổi mã nguồn.”

Trưởng nhóm có thể giao việc cho nhiều thành viên chạy song song, nhận phản hồi rồi điều phối vòng tiếp theo. Mỗi thành viên giữ phiên CLI riêng trong phiên team. Một yêu cầu có tối đa 12 vòng phân công và lượt tổng hợp cuối; không đồng nghĩa có thể chạy vô hạn.

**Đọc kết quả và gửi tiếp:** chọn phiên ở cột trái; chọn câu hỏi để quay về lượt cũ. Mở phần trao đổi thu gọn để xem thông điệp giữa các agent. Kết quả hỗ trợ Markdown, bảng và khối mã. Nhập yêu cầu tiếp theo ở cuối: Enter gửi, Shift + Enter xuống dòng. Có thể soạn nháp trong lúc team làm việc; gửi sau khi lượt hiện tại kết thúc.

![Hội thoại team với kết quả Markdown và ô gửi tiếp](docs/screenshots/vi/18-team-conversation.jpg)

**Tạm dừng / Tiếp tục:** tạm dừng ở ranh giới lượt agent, không bảo đảm hủy ngay lệnh đang chạy. **Cấu hình phiên:** khi phiên cho phép, sửa tên, project, thành viên, trưởng nhóm hoặc prompt; thay đổi áp dụng từ yêu cầu tiếp theo, giữ lịch sử. **Kết thúc phiên:** dừng công việc và giữ hội thoại đã lưu. **Mở terminal team:** xem tiến trình runner trực tiếp.

![Sửa cấu hình một phiên team có sẵn](docs/screenshots/vi/22-team-session-settings.jpg)

Tùy chọn leader có **full access + sudo** chỉ dùng khi thật sự cần quyền quản trị. Mật khẩu được xác thực trên máy thực thi, giữ trong bộ nhớ và hết hiệu lực khi kết thúc/restart dịch vụ; worker chuyển việc đặc quyền lên leader. Repo có script thiết lập sudo dành cho quản trị viên; đây không phải bước bắt buộc của quickstart.

**Xem luồng agent:** bấm **Luồng agent** hoặc tab **Luồng Agent · điều phối realtime**. Chọn node/thông điệp để xem agent nào nhận việc, trạng thái, PID, session/thread và nội dung trao đổi. Đây là thông điệp phối hợp được chia sẻ, không phải suy nghĩ nội bộ của model.

![Sơ đồ trưởng nhóm, Team Runner và các thành viên](docs/screenshots/vi/19-team-flow.jpg)

<a id="vi-usage"></a>
### 8. Usage, quota và chi phí

Trong **Agent Teams → Usage**, bấm **Làm mới usage**. Dữ liệu được gắn với tài khoản nguồn của agent và có thể bao gồm hoạt động ngoài team. Các clone dùng chung tài khoản có thể dùng chung quota; **không cộng các phần trăm quota** để suy ra quota team. Không có số liệu sẽ hiển thị chưa có dữ liệu, không coi là 0.

![Usage theo từng tài khoản nguồn — số liệu demo](docs/screenshots/vi/20-team-usage.jpg)

Trong quản lý tài khoản, dùng **Kiểm tra** để đọc trạng thái; quota Codex có thể được cập nhật qua nguồn hỗ trợ. Chi phí API/ngân sách nhập tay là số liệu do người dùng cung cấp, không phải hóa đơn tự động của nhà cung cấp. Nhóm tài khoản gốc và clone được minh họa ở [màn hình tài khoản](docs/screenshots/vi/08-agent-accounts.jpg).

<a id="vi-operations"></a>
### 9. Vận hành, dữ liệu và khắc phục lỗi

**Quản lý ứng dụng Docker:**

```sh
# Trạng thái và log
docker compose ps
docker compose logs -f app

# Mở shell bên trong container ứng dụng
docker compose exec app bash

# Dừng rồi chạy lại, không xóa container hoặc volume
docker compose stop
docker compose start

# Build lại và tạo lại container sau khi thay đổi mã nguồn
docker compose up -d --build

# Xóa container/network, giữ dữ liệu bền vững
docker compose down
```

Named volume `harbor_home` được mount tại `/home/node`, giữ tài khoản, hồ sơ agent, SSH config, workspace và dữ liệu ứng dụng khi thay container. Theo tên project Compose, volume thực tế có tên `agent-harbor_harbor_home`. **Dừng, restart hoặc tạo lại container sẽ dừng các tiến trình tmux/agent bên trong**; file và lịch sử đã lưu vẫn còn, nhưng tiến trình đang sống không được giữ. Đóng trình duyệt hoặc ngắt viewer không dừng container. Khi Docker Desktop hoặc máy chủ tắt, ứng dụng ngừng truy cập cho đến khi Docker chạy lại.

**Đặt lại dữ liệu có tính phá hủy:** `docker compose down -v` xóa cả named volume, gồm thông tin xác thực, project lưu trong đó và dữ liệu ứng dụng. Không dùng `-v` khi chỉ dừng hoặc cập nhật ứng dụng.

Project nằm ngoài `/home/node` chỉ bền vững nếu bạn cấu hình thêm volume hoặc bind mount. Chỉ chia sẻ những folder cần dùng; Compose mặc định không mount home của máy chủ hoặc Docker socket. LaunchAgent macOS `npm run service:install` chỉ là lựa chọn cho bản native, không thuộc luồng Docker.

| Dữ liệu | Vị trí / hành vi |
| --- | --- |
| Database, đăng ký máy, phiên, log, ảnh tạm | Docker: `/home/node/.local/share/terminal-monitor/` trong volume home bền vững; có thể đổi bằng `DATA_DIR` |
| Hồ sơ agent cá nhân / team | Nên nằm trong `/home/node` hoặc thư mục bền vững được mount rõ ràng |
| Hồ sơ mặc định | Cấu hình CLI của container tại `/home/node`, không phải hồ sơ trên máy Mac/Windows |
| Mật khẩu quản trị / token web | Lưu dưới dạng băm; đăng nhập web có thời hạn |
| API key và mật khẩu SSH đã lưu | File riêng được giới hạn quyền; quyền file không thay thế mã hóa ổ đĩa |
| Project làm việc | File nằm trên máy thực thi, không được sao chép về máy xem web tự động |

Không commit auth file, token, private key, database hoặc folder dữ liệu vào Git. Compose chỉ công bố `127.0.0.1:4310` trên máy chủ Docker; bên trong container riêng biệt, server lắng nghe `0.0.0.0:4310`. `localhost` trên máy khác không trỏ đến máy chủ của bạn. Truy cập từ xa cần tự cấu hình mạng, Host/Origin, TLS và giới hạn client; đổi `HOST` riêng lẻ không tạo thành cấu hình triển khai đầy đủ. Chế độ `DOCKER_LOCAL_SETUP=1` chỉ dành cho Compose công bố cổng qua loopback; không dùng nó với cổng public. Script VPN native tùy chọn vẫn có các giá trị riêng của deployment trong `scripts/service.js`.

| Triệu chứng | Kiểm tra / xử lý |
| --- | --- |
| Không mở được localhost:4310 | Kiểm tra Docker đang chạy, `docker compose ps` / `docker compose logs app`, và không có dịch vụ native cũ chiếm cổng 4310 |
| Máy hiện tại xuất hiện nhưng chưa chạy được phiên | Container đã có tmux; cài CLI cần dùng trong container và đăng nhập hồ sơ, hoặc chuẩn bị đúng máy SSH thực thi |
| Có agent mặc định ngay sau thêm máy | Đây là tham chiếu hồ sơ CLI hệ thống; thêm hồ sơ riêng nếu muốn tách tài khoản |
| Gỡ máy bị từ chối dù có nút mới | Build/tạo lại container bằng `docker compose up -d --build`, rồi tải lại trang |
| SSH không kết nối | Thử `docker compose exec app ssh …`; kiểm tra key/known_hosts trong container, xác thực, Node/tmux trên máy đích, dependency và đường dẫn repo |
| Không thấy thay đổi giao diện | Chạy `docker compose up -d --build`, rồi tải lại trình duyệt |
| Hộp chọn folder không mở | Docker dùng bộ duyệt folder trên web; đường dẫn thuộc máy đang chọn. Bản native macOS có thể cần quyền Automation/Finder |
| Quota trống hoặc CLI chưa xác định trạng thái | Kiểm tra provider/tài khoản; không suy ra có quyền dùng model chỉ từ việc tạo hồ sơ |

Các màn hình để đối chiếu: [thiết lập](docs/screenshots/vi/01-first-run.jpg), [máy SSH](docs/screenshots/vi/07-ssh-configuration.jpg), [hồ sơ agent](docs/screenshots/vi/08-agent-accounts.jpg), [usage](docs/screenshots/vi/20-team-usage.jpg).

Kiểm tra dành cho người phát triển: `npm test`, `npm run build`. Chi tiết API và kiểm chứng: [docs/API.md](docs/API.md), [docs/VERIFICATION.md](docs/VERIFICATION.md).
