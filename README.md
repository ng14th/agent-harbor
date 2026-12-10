# Agent Harbor — Terminal Monitor

Trang quản lý terminal agents chạy trên Mac. Node.js chạy trên host macOS để dùng
đúng CLI, cấu hình đăng nhập và thư mục project của bạn. Truy cập từ xa qua IP
Mesh riêng của Cloudflare One Client/WARP, không xuất bản public tunnel.

## Chạy

Yêu cầu: macOS, Node.js >= 22.13, `tmux`, và các CLI bạn muốn dùng.

```sh
brew install tmux
npm install
npm run build
npm start
```

Mở **http://localhost:4310 trên Mac** để tạo username và password lần đầu. Mật khẩu
cần ít nhất 12 ký tự. Trang thiết lập chỉ cho phép truy cập loopback, không cho
thiết lập qua tunnel hoặc LAN. Sau đó dùng tài khoản này để đăng nhập qua domain.

Trong lúc phát triển, dùng `npm run dev`; nếu đã có `dist`, server ưu tiên bản
build. Chạy lại `npm run build` để cập nhật giao diện.

## Chạy nền sau khi ngắt SSH

```sh
npm run build
npm run service:install
```

LaunchAgent `vn.lab14.terminal-monitor` tự chạy khi người dùng macOS đăng nhập,
tự khởi động lại web server nếu tiến trình thoát. Cài lần đầu chỉ bind
`127.0.0.1:4310` để thiết lập tài khoản trên Mac. Cấu hình VPN đã lưu được giữ
khi cài lại dịch vụ; mọi thao tác terminal vẫn yêu cầu đăng nhập.

```sh
# Trạng thái dịch vụ
launchctl print gui/$(id -u)/vn.lab14.terminal-monitor

# Restart sau khi thay đổi code/build
launchctl kickstart -k gui/$(id -u)/vn.lab14.terminal-monitor

# Gỡ dịch vụ web (giữ nguyên agent tmux)
npm run service:uninstall
```

Dữ liệu riêng ở `~/.local/share/terminal-monitor/`: SQLite, socket tmux và log
dịch vụ. Thư mục mode 0700; database chứa băm scrypt của mật khẩu và băm token
đăng nhập web. Mật khẩu quản trị chỉ được lưu dưới dạng băm.

## Chọn máy chủ và cách kết nối agent

Menu **Máy chủ** trên thanh trên cùng cho phép chọn **Máy hiện tại** hoặc thêm
máy qua SSH. SSH hỗ trợ key/ssh-agent, alias trong `~/.ssh/config`, và mật khẩu.
Xác minh fingerprint của máy đích trong `known_hosts` trước khi kết nối. Máy
đích cần Node.js ≥22.13, tmux và bản repo hiện tại đã chạy `npm ci`; điền folder
repo đó trong cấu hình. Companion chạy qua SSH stdio, không cần mở cổng public.
Mỗi máy giữ terminal, tài khoản và team riêng. Đổi máy hoặc đóng trình duyệt chỉ
ngắt phần xem; các phiên tmux vẫn chạy. Kết nối lỗi sẽ hiển thị lỗi của máy đã chọn.

Trong **Tài khoản agents → Thêm tài khoản**, chọn một trong ba cách:

- **CLI · đăng nhập**: dùng luồng đăng nhập của Codex, Claude hoặc Gemini.
- **CLI · API Key**: dùng CLI đã cài với key của nhà cung cấp tương ứng.
- **API trực tiếp**: gọi OpenAI Chat Completions, Anthropic Messages hoặc Gemini
  GenerateContent mà không cần CLI. Nhập tên model được cấp quyền cho key đó.

Hai chế độ API Key dùng hồ sơ riêng. Nút **Cấu hình key** thay key/model; key đã
lưu không hiển thị lại. Key và mật khẩu SSH nằm trong file riêng mode 0600 dưới
thư mục dữ liệu/hồ sơ, không trả về giao diện hoặc lưu trong Git. Đây là bảo vệ
bằng quyền file, không phải mã hóa ổ đĩa. Nút **Kiểm tra** xác nhận quyền truy cập
API models; chi phí API và ngân sách vẫn nhập thủ công.

Agent API trực tiếp giữ hội thoại theo phiên và có công cụ đọc/liệt kê/ghi file
trong workspace; skills được chia sẻ chỉ đọc. Chế độ này không chạy shell, test
hoặc plugin của CLI. Chọn CLI nếu cần các khả năng đó. Team có thể phối hợp các
chế độ trên; mỗi thành viên giữ phiên và thông tin xác thực riêng.

## Triển khai chỉ qua VPN Cloudflare One Client

Địa chỉ triển khai: **https://terminal.lab14.io.vn:8443**.

Mac và thiết bị truy cập phải kết nối Cloudflare One Client/WARP vào cùng tổ chức
`ngeen`. Mac hiện có Mesh IP `100.96.0.3`. DNS `terminal.lab14.io.vn` là bản ghi
**A → 100.96.0.3, DNS only**. Không tạo Published application route, Cloudflare
proxy hoặc cổng public cho hostname này. DNS có thể được tra cứu công khai, nhưng
IP đích là mạng riêng chỉ các thiết bị trong tổ chức mới định tuyến tới được.

Server chỉ lắng nghe `100.96.0.3:8443`, không bind IP LAN hoặc `0.0.0.0`. HTTP và
WebSocket còn kiểm tra địa chỉ socket nguồn thuộc `100.96.0.0/12`, không tin các
header `X-Forwarded-For` hay `CF-Connecting-IP` do client gửi. Username/password
và kiểm tra Host/Origin tiếp tục được áp dụng. Chứng chỉ TLS được cấp bằng DNS-01,
không cần công khai HTTP origin. Dùng cổng 8443 để chạy bằng tài khoản macOS thông
thường, không cần quyền root cho cổng 443.

Trên chính Mac, dùng **http://localhost:4310** để quản trị. Listener này chỉ bind
`127.0.0.1`, vẫn yêu cầu đăng nhập và không mở trên IP LAN. Nó cũng tránh việc
client WARP trên máy chủ phải tự đi vòng qua IP Mesh của chính mình.

Sau khi đã cấp chứng chỉ cho hostname và thiết lập admin qua localhost:

```sh
VPN_ADDRESS=100.96.0.3 npm run service:install
```

Chứng chỉ và private key đặt trong
`~/.local/share/terminal-monitor/tls/certificates/terminal.lab14.io.vn.crt` và
`terminal.lab14.io.vn.key`. Thư mục dữ liệu là 0700, không đưa key vào Git. Cấu hình
VPN được giữ trong `deployment.json` để `npm run service:install` không vô tình
mở lại cổng trên LAN. Nếu WARP chưa tạo IP Mesh khi đăng nhập Mac, launchd thử
khởi động lại cho đến khi địa chỉ đó khả dụng. Nếu enroll lại thiết bị và IP Mesh
đổi, cập nhật DNS và chạy lại lệnh cài dịch vụ với IP mới.

Để bảo trì cục bộ, `VPN_ADDRESS='' npm run service:install` chuyển về localhost
4310; lệnh này không mở LAN hoặc public Internet.

### Gia hạn chứng chỉ

Chứng chỉ được cấp qua DNS thủ công bằng `lego`; chưa có API token DNS để tự
gia hạn. Trước hạn, chạy lệnh sau, đặt TXT challenge mà lego yêu cầu vào Cloudflare,
nhấn Enter để xác minh, rồi restart dịch vụ khi có chứng chỉ mới:

```sh
lego run --domains terminal.lab14.io.vn --dns manual --accept-tos \
  --account-id terminal-monitor --path ~/.local/share/terminal-monitor/tls
launchctl kickstart -k gui/$(id -u)/vn.lab14.terminal-monitor
```

Không cần chuyển DNS sang Proxied hay mở public để gia hạn. Tài liệu:
[Cloudflare device-to-device](https://developers.cloudflare.com/cloudflare-one/setup/replace-vpn/device-to-device/)
và [lego DNS-01 thủ công](https://go-acme.github.io/lego/dns/manual/).

## Phiên terminal

- Tạo phiên Codex, Claude, Gemini hoặc shell. Bấm **Chọn thư mục** để duyệt các
  thư mục trên Mac, vào thư mục con, lên một cấp, về thư mục nhà hoặc ổ gốc,
  rồi bấm **Dùng thư mục này**. Có thể nhập đường dẫn trực tiếp. Trình chọn đọc
  thư mục trên Mac chạy dịch vụ, kể cả khi bạn đang mở web trên máy khác.
- Click phiên để xem và gõ trực tiếp; mở nhiều tab cùng phiên sẽ cùng điều khiển
  một terminal. Kích thước terminal theo client resize gần nhất.
- Đóng web, ngắt SSH hoặc restart web server chỉ detach client; tmux và agent
  vẫn chạy. Dừng phiên trong UI sẽ kết thúc tiến trình của phiên đó.
- Danh sách tiến trình bên ngoài được phát hiện từ `ps`; gom các tiến trình
  launcher/con cùng agent, không hiển thị command line hoặc nội dung prompt.
  Không thể lấy lại PTY của một phiên SSH/Desktop có sẵn bằng cách click vào đó.
- Agent dùng quyền phê duyệt mặc định; không tự bật chế độ bỏ qua xác nhận.
- Mac phải bật và có mạng. Máy ngủ sẽ tạm ngừng tác vụ; reboot/tắt máy mất tiến
  trình. Dùng chức năng resume của từng CLI để tiếp tục hội thoại sau reboot.
  Nếu cần chủ động giữ Mac thức khi cấp nguồn, có thể dùng `caffeinate -i`.
- Dịch vụ là LaunchAgent của người dùng, không đảm bảo tiếp tục khi đăng xuất
  tài khoản macOS. Nó không phụ thuộc vào phiên SSH.

tmux dùng socket riêng, không thay đổi cấu hình hoặc dừng phiên tmux khác:

```sh
tmux -S ~/.local/share/terminal-monitor/tmux.sock list-sessions
tmux -S ~/.local/share/terminal-monitor/tmux.sock attach -t SESSION_ID
```

## Agent Teams từ folder cấu hình

Trong tab **Agent Teams**, bấm **Tạo team mới**, đặt tên, chọn 2–6
hồ sơ Codex, Claude hoặc Gemini trong **Tài khoản agents**, rồi chọn một folder trống trên Mac.
Folder tài khoản chỉ cần xác thực CLI, không cần `agent.md` hay `config.json`.
Hai file này được tạo trong folder thành viên khi tạo team.
Bộ duyệt có nút **Tạo folder mới** để bạn đặt tên và tạo folder tại vị trí muốn
lưu. Team mới sao chép cấu hình và xác thực file sang các hồ sơ riêng trong
folder này; thay đổi file đăng nhập của team không sửa hồ sơ gốc. Nếu hồ sơ gốc
chưa có xác thực file, dùng lệnh login của hồ sơ thành viên để đăng nhập riêng.

```text
My Team/
  team.json
  agents/
    1-codex-business/
      agent.md
      config.json
      auth/
        auth.json
        config.toml
    2-codex-plus/
      agent.md
      config.json
      auth/
```

Chọn team trong **Team trên Mac**, chọn các thành viên muốn dùng và bấm **Tạo
phiên team**. **Mở folder agents** nhận folder hồ sơ Codex, Claude, Gemini hoặc
folder cha chứa nhiều hồ sơ, không cần `team.json`, `agent.md` hay `config.json`.
Hồ sơ chưa có trong danh sách được đăng ký từ folder hiện có mà không sửa xác
thực. Mở folder chỉ đọc và hiển thị; file vai trò/cấu hình được bổ sung khi lưu
chỉnh sửa, áp dụng skill hoặc bắt đầu phiên. Team đã tạo trước đó vẫn mở được.
Team có thể phối hợp Codex, Claude và Gemini; bất kỳ thành viên nào cũng có thể
làm trưởng nhóm. Hồ sơ Claude lưu xác thực trong Keychain có thể cần đăng nhập
riêng cho bản sao trong team. Thư viện cũ
vẫn xuất hiện dưới tên **Agents hiện có** để giữ các cấu hình và phiên trước.

Nút **Xóa team** gỡ team đang chọn khỏi danh sách quản lý. Tài khoản agent gốc,
hồ sơ riêng của team, folder và lịch sử vẫn được giữ; phiên đang chạy tiếp tục
hoạt động. Dùng **Mở folder agents** để thêm lại team khi cần.

Chọn **Tạo team mới**, hoặc chọn một team có sẵn rồi bấm **Thêm agents** để bổ
sung tài khoản chưa có trong team. Team đã tạo chứa tối đa sáu thành viên;
agent mới nhận bản sao xác thực riêng, kế thừa vai trò/model/effort/skills của
hồ sơ nguồn. Thành viên cũ và tài khoản nguồn được giữ nguyên. Phiên đang chạy
giữ danh sách thành viên đã chụp khi mở phiên; mở phiên mới để dùng agent vừa thêm.
Với folder hồ sơ CLI đã mở, nút này thêm liên kết tới tài khoản hiện có, giữ
nguyên folder và đăng nhập của hồ sơ.

`agent.md` mô tả vai trò, nhiệm vụ và cách làm việc của agent. Ví dụ planner
phân tích và điều phối, developer thực hiện và báo cáo kiểm tra. `config.json`:

```json
{
  "provider": "codex",
  "accountId": "mac-codex",
  "model": "gpt-6.1-sol",
  "effort": "high",
  "skillsPath": "/Users/ban/skills-chung"
}
```

`accountId` là ID tài khoản Codex, Claude hoặc Gemini trong tab **Tài khoản agents**, cũng được liệt
kê bên dưới mẫu cấu hình trong Agent Teams. Dùng ID hồ sơ riêng nếu muốn từng
agent dùng tài khoản khác nhau. File config chỉ tham chiếu tài khoản đã đăng
nhập; không chứa mật khẩu hay API key. Model cần khả dụng với tài khoản đó.
`effort` có thể để `null` hoặc bỏ qua để dùng mặc định của CLI.
Trên mỗi thẻ agent, bấm **Chỉnh sửa agent** để đổi tên hiển thị, chọn model, effort
và sửa trực tiếp `agent.md`, rồi bấm **Lưu agent**. Menu lấy model và effort được hỗ trợ từ
Codex theo tài khoản của agent. Với Claude/Gemini, nhập tên model hoặc alias
hợp lệ của CLI; dùng `default` để giữ model mặc định. Claude cho chọn effort;
Gemini dùng thiết lập thinking của CLI. Thay đổi được lưu vào các file trong folder;
phiên đang chạy giữ cấu hình đã chụp. Nếu file đã bị sửa ở nơi khác trong lúc
bạn đang chỉnh, web yêu cầu mở lại để tránh ghi đè thay đổi đó.
Trong thẻ **Folder agents**, bấm **Gỡ khỏi team** và xác nhận để bỏ một thành viên.
Tài khoản, thư mục, xác thực, skills chung và lịch sử vẫn được giữ. Phiên đang chạy
tiếp tục dùng danh sách thành viên đã chụp; thay đổi chỉ áp dụng khi tạo phiên mới.
Có thể thêm lại qua **Thêm agents**. Team còn dưới hai thành viên cần bổ sung agent
trước khi tạo phiên mới.

Trong thẻ **Folder agents**, chọn **Quyền** để lưu chế độ thực thi cho từng agent:
**Mặc định** giữ quyền hiện có; **Full access** bật toàn quyền công cụ CLI;
**Ask leader** chuyển thao tác cần cấp quyền cho trưởng nhóm duyệt trước khi chạy.
Trưởng nhóm tự quyết định các thao tác của mình. Quyết định cho phép/từ chối được
lưu trong hội thoại và xem được trên sơ đồ luồng. Lỗi hoặc hết thời gian duyệt
sẽ từ chối thao tác. Chế độ mới áp dụng từ phiên team mới; phiên đang có giữ
cấu hình đã chụp. Agent API trực tiếp giữ bộ công cụ file hiện có, không thêm shell.

`skillsPaths` là danh sách thư mục chứa skills; agent được hướng dẫn đọc các
`SKILL.md` phù hợp khi cần. Config cũ có `skillsPath` vẫn đọc được.

Mục **Nhiều thư mục skills** có nút **Thêm thư mục skills**, cho chọn nhiều lần
và bỏ từng folder. Đường dẫn trùng nhau được gộp lại. Bấm **Áp dụng skills cho
tất cả agents** để lưu `skillsPaths` cho team hiện tại. Danh sách này được giữ
riêng theo team khi thêm agent; thành viên mới nhận skills chung bên cạnh skills
riêng của hồ sơ. Thêm agent không xóa danh sách thư mục đang chọn nhưng chưa lưu.

Mục **Loại agent dùng thư mục chung** cho chọn Codex, Claude hoặc Gemini.
Chọn thư mục tương ứng (`.codex`, `.claude` hoặc `.gemini`), rồi bấm **Áp dụng
cho agents Codex/Claude/Gemini**. Nút hiển thị số agent cùng loại và chỉ lưu
nguồn dùng chung cho những agent đó trong team hiện tại; skills hiện có được giữ.
Bấm **Bỏ chọn** rồi áp dụng để tắt nguồn của riêng loại đang chọn.
Claude dùng chung skills, commands, agents, rules và hướng dẫn `CLAUDE.md` / `RTK.md`.
Gemini dùng chung skills, commands và hướng dẫn `GEMINI.md` / `RTK.md`; tài nguyên
được nối vào `.gemini` bên trong hồ sơ riêng của mỗi agent. Xác thực, settings và
lịch sử của các hồ sơ được giữ riêng. Phiên mới dùng cấu hình vừa lưu.

Nguồn Codex dùng chung chỉ áp dụng cho thành viên Codex.
Khi mở phiên team mới, Codex dùng các thiết lập bật plugin/marketplace và tài
nguyên cache plugin, skills, rules từ nguồn chung. Nội dung `AGENTS.md` và
`RTK.md` được đưa vào prompt. Lệnh `rtk` cần có trong PATH trên Mac (máy này đã
cài). Hồ sơ vẫn giữ CODEX_HOME riêng, auth.json, config.toml, MCP credentials và
lịch sử riêng. Liên kết tài nguyên do web quản lý được theo dõi riêng để có thể
đổi/tắt nguồn mà giữ tài nguyên cá nhân có sẵn. Nguồn chia sẻ là tài nguyên sống;
cập nhật file nguồn cũng cập nhật nội dung được liên kết. Plugin cần hỗ trợ CLI
và có thể yêu cầu kết nối/xác thực riêng; tính năng chỉ có trên Desktop không tự
trở thành công cụ của CLI. Mở phiên mới sau khi lưu cấu hình.

Chọn **2–6 thành viên**, bấm **Tạo phiên team**, chọn trưởng nhóm, thư mục làm việc,
prompt điều phối chung và nhiệm vụ. Trưởng nhóm dựa vào tên và vai trò để phân công
cho một hoặc nhiều thành viên chạy song song. Sau khi nhận đủ kết quả trong vòng,
trưởng nhóm có thể yêu cầu sửa hoặc chuyển phát hiện cho thành viên khác,
rồi tổng hợp trả lời. Hội thoại và kết quả được lưu trong tab; **Mở terminal
team** xem tiến trình trực tiếp. Mỗi yêu cầu có tối đa 12 vòng phân công và một lượt
tổng hợp cuối; mỗi lượt xử lý tối đa 30 phút. Mỗi agent giữ một tiến trình CLI
và một phiên hội thoại riêng xuyên suốt phiên team, kể cả lúc đang chờ. Codex
dùng App Server thread, Claude dùng stream JSON hai chiều, Gemini dùng ACP.
Codex CLI ưu tiên `model` và `model_reasoning_effort` trong `config.toml` của hồ sơ riêng;
app không gán model mặc định. Danh sách model lấy theo `model_catalog_json` trong
cấu hình đó; khi clone hồ sơ, catalog được sao chép vào folder clone. Sửa model/effort
trên web cũng cập nhật `config.toml`.
Vai trò và cấu hình được nạp ở lượt đầu; các lượt sau chỉ nhận yêu cầu cùng
những thông điệp chung mới. Ngữ cảnh và kết quả công cụ được CLI giữ trong
chính phiên của agent.

Codex dùng sandbox read-only cho trưởng nhóm và workspace-write cho thành viên.
Claude dùng plan với Read/Glob/Grep cho trưởng nhóm, acceptEdits cho thành viên;
thao tác cần hỏi quyền thêm được từ chối để không treo phiên.
Gemini dùng plan cho trưởng nhóm và auto_edit cho thành viên. Đây là các cơ chế
quyền riêng của từng CLI; lệnh cần phê duyệt thêm có thể bị từ chối. Không bật
bypass/yolo. Các agent làm việc lần lượt trong cùng thư mục. Vai trò/model/tài khoản/đường dẫn
skill được chụp lại khi tạo phiên; nội dung skill vẫn đọc từ thư viện chung.

Sau mỗi kết quả, runner chuyển sang **Chờ yêu cầu tiếp** và terminal vẫn sống.
Nhập tại ô **Yêu cầu tiếp theo** rồi bấm **Gửi tiếp**, hoặc nhập một dòng trong
terminal team. Lịch sử chung được lưu để hiển thị và chuyển phần trao đổi mới
cho đúng agent; mỗi agent tiếp tục trong phiên native đã mở. Phiên cũ đã hoàn tất có thể được khởi chạy lại trong
terminal cũ khi gửi tiếp. Nếu terminal đã bị xóa, **Mở terminal team** hoặc
**Gửi tiếp** tạo một terminal mới cho cùng lịch sử; mở lại không tự chạy lại
prompt cũ. Mã phiên từng agent được lưu riêng trong `agent-sessions.json`.
Khi phải mở lại tiến trình, ứng dụng dùng đúng thread/session ID đó; nếu không
khôi phục được, phiên báo lỗi để bạn xử lý. Cần giữ cả dữ liệu phiên của CLI
và cấu hình/lịch sử của ứng dụng. Phiên team cũ đang chờ được chuyển sang cơ
chế này khi mở lại hoặc gửi tiếp, nạp lịch sử cũ một lần; công việc đang chạy
được giữ nguyên cho đến khi hoàn tất.

Tab **Agent Teams** dùng bố cục hội thoại: lịch sử phiên ở cột trái, các câu hỏi
của phiên ở cột kế bên và câu trả lời ở giữa. Chọn một câu hỏi để quay lại đúng
lượt hỏi–đáp. Kết quả hiển thị Markdown với tiêu đề, danh sách, bảng và khối mã;
trao đổi nội bộ của agent nằm trong phần thu gọn của mỗi lượt. Ô prompt nằm
dưới khung chat: Enter để gửi, Shift + Enter xuống dòng. Có thể soạn bản nháp
trong lúc team đang xử lý; chỉ gửi được sau khi team xong lượt hiện tại.
Trên màn hình nhỏ, dùng nút **Phiên** và **Câu hỏi** để mở lịch sử.

Bấm **Luồng agent** để mở **Sơ đồ luồng làm việc**: chọn phiên để xem agent
đang xử lý, trưởng nhóm giao việc cho ai và phản hồi đi qua Team Runner.
Chọn một agent để xem lệnh khởi chạy, PID, thread/session ID và trao đổi gần
nhất; bấm **Xem trên sơ đồ** trong lịch sử để đọc một thông điệp cụ thể.
Hai Codex vẫn là hai tiến trình CLI riêng, mỗi tiến trình chạy
`codex app-server --stdio`; Team Runner gửi/nhận JSON-RPC qua stdin/stdout
và tiếp tục thread của từng agent. Không có executable tên `codex-server`.
Sơ đồ nhận thông báo WebSocket và đối chiếu trạng thái mỗi hai giây; đóng
tab chỉ ngắt xem, team vẫn làm việc. Nội dung phản hồi xuất hiện khi agent
hoàn tất lượt; đây là các thông điệp được chia sẻ giữa agent, không phải
luồng suy nghĩ nội bộ. Phiên cũ chưa ghi nhận lệnh/PID sẽ hiện thiếu dữ liệu
cho đến khi runner được mở lại; xem sơ đồ không khởi chạy lại agent.

Màn hình terminal có bố cục kiểu ChatGPT: danh sách phiên bên trái, nội dung
ở giữa và ô nhập bo tròn phía dưới. Trên tablet, bấm **Phiên** để mở danh sách;
ô nhập theo chiều cao màn hình khi bàn phím ảo mở.
Chữ đang gõ được chuyển ngay vào terminal, kể cả khi sửa/xóa; **Enter** hoặc
nút mũi tên chỉ xác nhận gửi, không gửi lặp nội dung. **Shift + Enter** xuống dòng.
Nếu terminal không hỗ trợ dán nhiều dòng, bản nháp nhiều dòng được giữ trong
ô nhập đến khi bấm Enter. Bộ gõ tiếng Việt hoàn tất ký tự trước khi đồng bộ.
Nội dung được giữ riêng khi đổi terminal hoặc mất kết nối.
**Phím điều khiển** cung cấp Enter, Tab, Esc, mũi tên và Ctrl + C; gửi hoặc xóa
bản nháp trước khi dùng phím điều khiển khác. Bật **Tương tác trực tiếp** khi
cần thao tác trong màn hình CLI và ô nhập đang trống.
Chế độ nhập riêng vẫn cho phép terminal trả lời các truy vấn giao thức của CLI.
Markdown được xử lý bằng Marked rồi lọc qua DOMPurify; HTML thực thi, ảnh và
liên kết JavaScript không được đưa vào hội thoại.

Trong đầu phiên, **Tạm dừng** chờ lượt agent hiện tại hoàn tất rồi giữ nguyên
team trước lượt tiếp theo; **Tiếp tục** chạy tiếp từ vị trí đó, giữ lịch sử và
phiên của từng agent. Khi đang tạm dừng, bạn vẫn có thể soạn bản nháp nhưng
chưa gửi yêu cầu mới. Phiên cũ đang rảnh tự nâng cấp khi bấm Tạm dừng; nếu
phiên cũ đang chạy, chờ lượt hiện tại hoàn tất để dùng nút này.

Đóng trình duyệt hoặc restart web server không dừng team. Dừng terminal team
sẽ dừng cả CLI thành viên đang thực hiện; hội thoại đã lưu vẫn còn. Mỗi lượt sử
dụng quota của tài khoản đã chọn. Để đổi đăng nhập của hồ sơ đang giữ kết nối
trong team, dừng terminal team trước. Mở **Phiên riêng của từng agent** trong
chi tiết phiên để xem trạng thái, mã phiên và PID.

## Tài khoản agents

Mở **Tài khoản agents** để xem hồ sơ mặc định của Mac và thêm tài khoản Codex,
Claude hoặc Gemini. Trong **Thêm tài khoản**, chọn **Cá nhân** để dùng folder
riêng, hoặc **Dùng chung** để dùng folder gốc của CLI qua mục **Mặc định trên Mac**
đã có. Hồ sơ dùng chung không tạo thêm mục trùng lặp; nếu chưa đăng nhập, web
mở luồng đăng nhập của hồ sơ gốc. Với hồ sơ cá nhân, chọn folder trống bằng bộ
duyệt; có thể tạo folder mới ngay tại đó. Các folder mặc định và hồ sơ đang có
được chặn để tránh ghi đè. Sau khi tạo, web sinh lệnh **Lệnh login terminal**:
sao chép vào terminal trên Mac và hoàn tất đăng nhập. Biến môi trường chỉ áp
dụng trong lệnh đó, không đổi cấu hình shell mặc định. Bấm **Kiểm tra đăng
nhập** sau khi hoàn tất. Bạn vẫn có thể dùng **Đăng nhập** trên web để mở terminal
xác thực chính thức của CLI:

- Codex: `codex login --device-auth`. Mở URL được CLI hiển thị trên thiết bị của
  bạn và nhập mã. Tài khoản/workspace cần cho phép device auth.
- Claude: `claude auth login --claudeai`. Mở URL CLI cung cấp; nếu nhà cung cấp
  trả mã xác thực, dán mã vào terminal theo hướng dẫn.
- Gemini: mở CLI và làm theo màn hình xác thực. Đăng xuất bằng nút **Đăng xuất**,
  sau đó gõ `/auth logout` trong terminal. Dừng phiên xác thực sau khi hoàn tất.

Bấm **Kiểm tra** để cập nhật trạng thái, email/phương thức đăng nhập khi CLI
cung cấp. Trạng thái chỉ chứng minh đăng nhập đã được lưu cục bộ, không xác nhận
hiệu lực token, gói trả phí hay quota trên server. Web không nhận mật khẩu của
OpenAI/Anthropic/Google, và API không trả token hoặc nội dung file credential.
Khi đã đăng nhập, nhóm điều khiển hiện **Kiểm tra** và **Đăng xuất**, ẩn nút
**Đăng nhập** cùng lệnh login. Khi tải danh sách, web tự đọc trạng thái cục bộ
và dùng cache tối đa 60 giây; nút Kiểm tra luôn đọc lại trạng thái từ CLI.

**Tài khoản agents** hiển thị agent gốc theo từng hàng, có tìm tên và lọc theo
Codex/Claude/Gemini, Dùng chung/Folder riêng. Mở danh sách clone trong hàng để
xem tên team và đường dẫn. Xem quota/token của thành viên tại tab **Usage**
trong team. Clone của clone vẫn nằm dưới agent gốc ban
đầu. Nếu team đã gỡ khỏi danh sách, nhãn team cũ vẫn được giữ. Hồ sơ đã gỡ chỉ
hiển thị trong mục **Đã gỡ**. Usage/quota từng hồ sơ giữ nguồn và
thời điểm riêng, không cộng dồn phần trăm quota giữa các clone.

Hồ sơ riêng và các clone của nó chuyển sang **Đã gỡ**, đồng thời được gỡ khỏi
mọi team sau khi đăng xuất thành công; folder, lịch sử và usage vẫn được giữ.
Chỉ hồ sơ được chọn thực hiện đăng xuất nhà cung cấp; file xác thực của clone
được giữ trong mục Đã gỡ. Khi gỡ, đường dẫn riêng trong database được xóa để có thể tạo hồ sơ mới tại đó.
Bấm **Khôi phục hồ sơ** để dùng folder quản lý theo ID rồi đăng nhập lại;
thành viên team không tự thêm lại. Nút Đăng xuất chỉ bật khi hồ sơ và các clone
không có phiên hoạt động, kể cả phiên team đang tạm dừng.
Hồ sơ mới chưa đăng nhập không tự bị gỡ. Nếu CLI đăng xuất lỗi, hồ sơ vẫn nằm
trong danh sách. Với Gemini, web hoàn tất gỡ sau khi `/auth logout` xong.
Các mục **Mặc định trên Mac** luôn được giữ.

Khi tạo terminal, chọn **Tài khoản** tương ứng. Các hồ sơ mới dùng folder bạn chọn (hồ sơ cũ giữ vị trí đang có) qua `CODEX_HOME`, `CLAUDE_CONFIG_DIR` và
`GEMINI_CLI_HOME`. Claude dùng Keychain tương ứng thư mục cấu hình trên macOS;
Codex dùng file credential riêng. Không di chuyển/đổi tên các thư mục này.
Biến môi trường xác thực của provider từ tiến trình dịch vụ được loại khỏi hồ
sơ riêng để tránh dùng nhầm API key hoặc daemon của tài khoản mặc định.

Các mục **Mặc định trên Mac** dùng chung đăng nhập với CLI và ứng dụng ngoài web;
đổi đăng nhập ở đây có thể ảnh hưởng các ứng dụng đó. Web chặn login/logout nếu
tài khoản còn phiên được quản lý đang chạy, nhưng không quản lý được phiên ngoài
web. Muốn dùng tài khoản khác đồng thời, thêm một hồ sơ riêng.

Usage được tách theo hồ sơ. Sau khi bắt đầu đổi đăng nhập, số liệu log trước thời
điểm đổi không được dùng cho quota tự động của lần đăng nhập mới. Báo cáo nhập tay
vẫn có nguồn và thời điểm riêng; hãy cập nhật lại nếu đổi chủ tài khoản của hồ sơ.

Tham khảo [Codex authentication](https://developers.openai.com/codex/auth/),
[Claude nhiều tài khoản](https://code.claude.com/docs/en/authentication#log-in-with-multiple-accounts)
và [Gemini user isolation](https://geminicli.com/docs/cli/enterprise/#user-isolation-in-shared-environments).

## Usage: nguồn và giới hạn

| Dữ liệu | Cách lấy |
| --- | --- |
| Quota Codex | Thẻ Tài khoản agents tự cập nhật quota 5 giờ / 7 ngày và thời gian reset; Làm mới quota trong tab team đọc `account/rateLimits/read` qua Codex App Server bằng đúng hồ sơ đã chọn; không cần log phiên. Log là nguồn dự phòng, luôn có thời điểm ghi nhận và reset |
| Tokens Codex | Nếu có, tổng token tài khoản từ `account/usage/read`; nếu không thì token phiên từ log, với nhãn phạm vi riêng |
| Tokens Claude | `~/.claude/stats-cache.json`; hiển thị ngày cache, có thể rất cũ |
| Quota Claude/Gemini | Xem `/usage` hoặc `/stats model` trong terminal; báo cáo thủ công vào UI |
| Chi phí và ngân sách API | Nhập tay từ dashboard nhà cung cấp; chưa tự đồng bộ hóa đơn |

Quota thường thuộc tài khoản, nhiều terminal có thể dùng chung. Không quy đổi
token thành phần trăm quota hoặc coi token/cache là chi phí thực trả. Log là
dữ liệu được ghi nhận trước đó, không gọi endpoint kiểm tra quota trực tiếp;
phiên CLI chưa ghi log mới thì số hiển thị có thể cũ. Quota đã qua reset được
đánh dấu cũ; không tự đoán giá trị mới. Nếu CLI đổi định dạng, mục tự động có
thể trống. Báo cáo nhập tay luôn được hiển thị riêng với nguồn “Nhập tay”.

Tài liệu tham khảo:
[Codex usage](https://help.openai.com/en/articles/11369540-using-codex-with-your-chatgpt-plan),
[Claude usage](https://support.claude.com/en/articles/14552983-models-usage-and-limits-in-claude-code),
[Gemini quota](https://geminicli.com/docs/get-started/),
[tmux](https://github.com/tmux/tmux/wiki/Getting-Started).

## Kiểm tra

```sh
npm test
npm run build
```

Integration tests dùng SQLite, tmux và PTY thật trong thư mục `/tmp` riêng. Kiểm
tra login, CSRF/Origin/Host, WebSocket auth, ngắt client, nhiều client, resize,
restart server giữ state shell, logout, giới hạn login và usage. Không gọi model
hay tiêu quota nhà cung cấp. Hợp đồng API: [docs/API.md](docs/API.md).

Biến môi trường: `HOST` (mặc định 127.0.0.1), `PORT` (4310), `PUBLIC_ORIGIN`
(`https://terminal.lab14.io.vn`), `DATA_DIR`, `WORKSPACE_ROOT`.

Để reset mật khẩu khi bị quên: dừng web server, sao lưu database, dùng `node:sqlite`
xóa setting `admin` và toàn bộ bảng `logins`, rồi khởi động lại và thiết lập qua
localhost. Việc này không dừng các agent trong tmux. Không xóa thư mục dữ liệu
hoặc socket trong khi còn phiên đang chạy.

Terminal riêng và tiến trình agent trong team độc lập: cùng tài khoản có thể mở
terminal và tham gia team đồng thời, với PID và hội thoại riêng. Dừng một bên
không dừng bên còn lại. Chỉ khóa thêm/chạy agent khi hồ sơ đang đăng nhập, đăng
xuất, kiểm tra xác thực, cài CLI hoặc gỡ hồ sơ; phiên chat thường không khóa chọn.

### Full access và sudo cho từng phiên team

Khi tạo phiên team, tick **Leader chạy thao tác cần full access + sudo trên máy chủ**, nhập
mật khẩu của tài khoản chạy agent trên máy chủ đang chọn rồi bấm **Bắt đầu team**.
Nếu chọn máy chủ SSH, xác thực được thực hiện trên máy chủ SSH đó. macOS dùng
Directory Services; Linux dùng Linux-PAM `unix_chkpwd` (mật khẩu tài khoản local).
Máy chủ kiểm tra quyền sudo trước khi khởi chạy; tài khoản root đã có quyền quản trị.
Chỉ hỗ trợ các thành viên CLI. Trong **Cấu hình phiên**, cũng có thể bật quyền và
nhập mật khẩu khi phiên đang chờ hoặc đã dừng; để trống giữ quyền còn hiệu lực,
bỏ tick để thu hồi. Quyền mới áp dụng từ yêu cầu tiếp theo.

Quyền full access và sudo chỉ được chuyển cho leader; worker sửa file và chạy
lệnh thường trong workspace. Khi cần quyền cao, worker gửi `privileged_request`
gồm command, cwd và lý do; leader kiểm tra, thực thi rồi phân công tiếp kèm kết quả.
Quyền đã lưu của các agent được giữ nguyên. Leader dùng sudo wrapper của phiên để cài
thư viện, build hoặc deploy khi công việc cần quyền quản trị. Mật khẩu giữ trong
bộ nhớ; file job chỉ giữ thông tin kết nối tới dịch vụ askpass tạm thời. Không
thêm rule sudoers. Kết thúc phiên hoặc restart web server sẽ thu hồi thông tin
xác thực sudo; mở **Cấu hình phiên** để nhập lại mật khẩu và cấp lại quyền. Những thay đổi đã deploy không
bị hoàn tác. Full access và sudo vẫn chịu các giới hạn SIP/quyền riêng tư macOS.

### Sudo không mật khẩu cho tài khoản quản trị

Agent Harbor hiện chỉ có tài khoản quản trị web. Các terminal và agent local chạy
bằng tài khoản macOS của dịch vụ. Để cấp sudo không mật khẩu cho tài khoản đó,
chạy một lần trong Terminal của Mac bằng đúng tài khoản quản trị chạy dịch vụ:

```sh
cd /Users/mac-dev05/project/terminal-monitor
sudo /bin/bash scripts/enable-admin-sudo.sh
```

macOS yêu cầu mật khẩu ở bước cài rule này. Script chỉ chấp nhận tài khoản gọi
sudo thuộc nhóm admin và tạo rule riêng cho tài khoản đó, không cấp cho cả nhóm.
Quyền áp dụng cho mọi tiến trình cùng tài khoản macOS, không giới hạn theo
đăng nhập web. Không cần khởi động lại terminal; kiểm tra bằng
`sudo -n /usr/bin/id -u`, kết quả phải là `0`. Script in lệnh thu hồi sau khi cài.
Sandbox và quyền công cụ của từng CLI vẫn có thể chặn agent chạy sudo;
cấu hình này chỉ thay đổi việc macOS yêu cầu mật khẩu.

### Chọn thư mục và cài CLI trực tiếp

Trên tablet hoặc thiết bị cảm ứng, nút Chọn folder mở bộ duyệt ngay trong web để chọn thư mục trên máy chủ đang chọn, kể cả folder ẩn; các form hỗ trợ tạo folder có thêm nút Tạo folder mới. Trên desktop, nút này mở hộp thoại thư mục gốc của macOS trên máy chủ; máy chủ cần có phiên đăng nhập đồ họa và quyền Automation cho Finder.

Trong terminal, vuốt một ngón lên/xuống để cuộn nội dung, kể cả lịch sử tmux. Giữ ngón tay trên chữ khoảng nửa giây rồi kéo để bôi đen, thả tay và nhấn **Ctrl+C** (hoặc **Cmd+C**) hay bấm **Sao chép** bên dưới terminal. Kéo chọn bằng chuột/trackpad cũng tạo vùng chọn ngay trong trình duyệt, kể cả khi CLI đang bật chế độ chuột; thao tác này không chuyển xuống host. Chữ được chép vào clipboard của thiết bị đang mở web qua sự kiện Copy của trình duyệt hoặc Clipboard API; dùng **Ctrl+V** để dán trong ứng dụng khác trên tablet. Khi không chọn chữ, Ctrl+C giữ hành vi terminal theo chế độ tương tác hiện tại. Nếu trình duyệt không cho ghi clipboard, app mở chữ đã chọn trong ô văn bản để dùng menu sao chép của thiết bị. Chạm để tương tác và thao tác nhiều ngón vẫn được giữ riêng.

Trong Thêm tài khoản agent, chọn **CLI · cài bằng lệnh**, dán lệnh nhà cung cấp và chọn folder hồ sơ riêng. Bấm **Cài CLI ngay** để chạy trong terminal quản lý của app, xem kết quả hoặc dừng tiến trình. Folder hiện có được dùng lại để cài đè; folder của hồ sơ đã gỡ được đăng ký thành hồ sơ mới và chế độ API cũ chuyển sang CLI. Không cài đè khi hồ sơ đang có phiên chạy. Lệnh dùng thư mục làm việc và các biến CLAUDE_CONFIG_DIR / CODEX_HOME / GEMINI_CLI_HOME tương ứng; Tiến trình cài có thư mục home riêng và liên kết .claude/.codex/.gemini về đúng hồ sơ, nên script dùng đường dẫn mặc định theo home cũng ghi vào hồ sơ đã chọn. Thư mục home của dịch vụ và cấu hình mặc định trên máy chủ không bị thay đổi. Lệnh không được lưu vào metadata tài khoản; file chạy tạm mode 0600 tự xóa khi bắt đầu. Các tài khoản API cũ vẫn hoạt động; form tạo mới chỉ cung cấp các lựa chọn CLI.

### Ảnh trong terminal và phiên team

Dán ảnh bằng Cmd+V / Ctrl+V vào ô nhập, hoặc dùng nút **Ảnh**. Mỗi lượt tối đa 4 ảnh PNG/JPEG/WebP/GIF; ảnh lớn được tối ưu trong trình duyệt xuống tối đa 1 MB trước khi tải lên. Có thumbnail và nút bỏ ảnh trước khi gửi. Ảnh chưa gửi chỉ giữ trong RAM trình duyệt; bấm Gửi mới tạo file tạm cho agent đọc. Terminal CLI nhận đường dẫn ảnh trên máy chủ để agent đọc bằng công cụ của nó; phiên team gửi ảnh qua giao thức hình ảnh của Codex, Claude hoặc Gemini. Model được chọn phải hỗ trợ hình ảnh.

Mục **Ảnh trong phiên** ghi nhãn **Ảnh bạn gửi**, **Ảnh AI tạo** và **Ảnh trong thư mục** theo nguồn. Ảnh đang chọn nhưng chưa gửi có nhãn riêng. Thư viện tự mở khi có ảnh mới; link ảnh trong terminal mở bằng trình xem của app. Với Codex CLI, app nhận diện file exec-UUID được nhắc trong output của chính terminal, chỉ đọc ảnh mới hơn thời điểm bắt đầu phiên trong generated_images của đúng hồ sơ Codex. Thư viện hiển thị ảnh đã tải lên, ảnh mới tạo trong workspace (quét tối đa 4 cấp, bỏ folder ẩn và node_modules) và kết quả ảnh từ giao thức Codex/Gemini được lưu riêng. Markdown ảnh trong phản hồi cũng được hiển thị; bấm thumbnail để phóng to. Ảnh trên máy chủ chỉ đọc trong workspace hoặc vùng ảnh riêng của phiên, hỗ trợ ảnh kết quả tối đa 8 MB. Link ảnh HTTPS do AI trả về tải trực tiếp từ máy chủ ảnh qua trình duyệt; không chuyển tiếp cookie ứng dụng. Không có quyền đọc ảnh từ phiên khác qua API.

Ảnh đính kèm và bản sao ảnh AI do app quản lý được xóa khi kết thúc/xóa phiên; phiên dừng tự nhiên được dọn nền mỗi 5 giây. Team đang idle vẫn là phiên tiếp tục làm việc nên giữ ảnh đến khi kết thúc. Upload dang dở chưa gắn với phiên chạy sẽ hết hạn sau 5 phút. Cache/thumbnail và bản nháp ảnh được giải phóng khi phiên kết thúc; lịch sử sau đó hiển thị ảnh đã được dọn. File ảnh sản phẩm trong workspace không bị xóa. Restart web server không xóa ảnh của các tiến trình vẫn đang chạy; kết nối tmux chưa xác định được trạng thái không được coi là kết thúc phiên.

Trong **CLI · nhập file cấu hình** hoặc **Nhập cấu hình** của Codex, ô
**Đường dẫn codex-models.json** nhận đường dẫn file trên máy chủ (tối đa 2 MiB).
App sao chép file vào hồ sơ riêng và cập nhật `model_catalog_json`; chỉ nhập
đường dẫn cũng được, model/effort và token hiện có được giữ nguyên.
