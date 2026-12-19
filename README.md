<div align="center">
  <img src="./public/icon.svg" alt="Sổ Thu Chi Logo" width="96" height="96" />

  # 📒 Sổ Thu Chi

  **Ứng dụng quản lý chi tiêu & công nợ tự động 90% cho người Việt — Giao diện dễ dùng như Shopee, chặn rò rỉ trước khi quẹt tiền, chốt sổ dưới 60 giây mỗi tối.**

  [![License: MIT](https://img.shields.io/badge/License-MIT-EE4D2D.svg)](#-giấy-phép--đóng-góp)
  [![Platform: iPhone & Android PWA](https://img.shields.io/badge/Mobile_PWA-iPhone_%26_Android-00A88F.svg)](#-cài-lên-điện-thoại-iphone--android--bật-tự-đọc-tin-nhắn)
  [![VN Banks: 15+ Supported](https://img.shields.io/badge/Ngân_hàng_%26_Ví_VN-15%2B_Hỗ_trợ_sẵn-f59e0b.svg)](#-danh-sách-ngân-hàng--ví-điện-tử-việt-nam-hỗ-trợ-sẵn)
  [![Self-Hosted: Docker 1-Command](https://img.shields.io/badge/Self--Hosted-100%25_Free_%26_Private-2563eb.svg)](#-cài-đặt--chạy-ngay-trong-60-giây)
  [![Tests: 17/17 Passing](https://img.shields.io/badge/Tests-17%2F17_Passing-16a34a.svg)](#-kiểm-thử--phát-triển)

  <br />

  [![Deploy to Render](https://render.com/images/deploy-to-render-button.svg)](https://render.com/deploy?repo=https://github.com/hungprodn4-droid/so-thu-chi)

  *Mã nguồn mở 100% miễn phí • Tự host cho cá nhân, gia đình & hội bạn bè • Không quảng cáo • Không bán dữ liệu tài chính • Không cần giao mật khẩu ngân hàng.*
</div>

---

## 💥 Tại sao 90% chúng ta bỏ app quản lý chi tiêu chỉ sau 2 tuần?

Hầu hết các app quản lý chi tiêu hiện nay đều chết ở **3 lỗi thiết kế kinh điển**:

1. **Nhập liệu quá phiền:** Mua ổ bánh mì 20k hay ly trà đá 10k cũng phải mở khóa máy → mở app → bấm dấu `+` → chọn ví → chọn danh mục → gõ số → lưu. Quá 3 ngày là nản!
2. **Báo cáo luôn đến muộn:** Cuối tháng app mới vẽ một biểu đồ hình tròn thật đẹp... chỉ để thông báo rằng **bạn đã tiêu sạch tiền từ tuần trước**.
3. **Số liệu bị méo mó hoàn toàn so với tiền thật trong túi:**
   - Rút `500k` từ Vietcombank nạp vào MoMo → app tính thành *tiêu mất 500k*.
   - Đi ăn lẩu nhóm trả trước bill `1.000.000đ`, 3 người bạn chuyển khoản trả lại `750.000đ` → app tính thành *bạn ăn hết 1 triệu* và *có thêm 750k thu nhập*!
   - Quẹt **Thẻ tín dụng** mua hàng `450k`, cuối tháng trích ngân hàng trả sao kê thẻ → bị trừ chi tiêu **2 lần** (`900k`)!

👉 **Sổ Thu Chi** được sinh ra để giải quyết dứt điểm tất cả những nỗi đau đó: **Tự động thu thập 90% biến động số dư, làm sạch số liệu 99%, giao diện trực quan kiểu Shopee ai nhìn 3 giây cũng biết dùng, và chỉ tốn dưới 60 giây mỗi ngày.**

---

## ⚡ So sánh nhanh: App truyền thống vs. Sổ Thu Chi

| Tình huống thực tế | App chi tiêu truyền thống 😩 | 📒 Sổ Thu Chi (Open Source) 🚀 |
| :--- | :--- | :--- |
| **Quét QR / Chuyển khoản ngân hàng** | Phải tự mở app gõ tay lại từng giao dịch | **Tự động đọc thông báo biến động số dư** (Android MacroDroid / iOS Shortcuts / Telegram) |
| **Trả tiền mặt mua phở, đổ xăng** | Bấm 5–6 bước chọn menu | Gõ hoặc nói 1 câu vào thanh cam đầu trang: **`"phở 45k tiền mặt"`** (2 giây, 0đ phí AI) |
| **Con số to nhất ở màn hình chính** | Tổng số dư các ví (gây ảo giác đang nhiều tiền) | **`Hôm nay được tiêu` (Safe-to-Spend)** — đã trừ sẵn Tiết kiệm, Tiền nhà, Quỹ tích lũy & Trả góp |
| **Nạp ví MoMo / Chuyển khoản nội bộ** | Dễ bị tính đúp vào tổng Chi hoặc tổng Thu | **Tự khớp cặp `±15 phút`** thành `Chuyển ví (0đ chi tiêu)` |
| **Ứng tiền ăn nhóm (Chi hộ)** | Phình to chi tiêu cá nhân & thu nhập ảo | **Gắn link hoàn tiền** trực tiếp vào hóa đơn gốc → chỉ ghi nhận đúng phần bạn thực tiêu |
| **Quẹt Thẻ tín dụng & Trả góp 0%** | Trả sao kê cuối tháng bị tính chi tiêu lần 2 | Quẹt thẻ tự cộng **Dư nợ thẻ**; bấm **Trả sao kê** tính `0đ chi lần 2`; **Trả góp** tự giữ tiền mỗi tháng |
| **Tiền làm ăn / Tiền cầm hộ quỹ nhóm** | Trộn chung làm loạn hạn mức tiêu cá nhân | **Tách cứng 3 Sổ** (*Cá nhân • Làm ăn • Giữ hộ*) đổi qua lại trong 1 chạm |
| **Chi phí & Quyền riêng tư** | Thu phí thuê bao tháng/năm, dữ liệu nằm trên cloud hãng | **Miễn phí trọn đời (MIT)**, tự giữ file SQLite riêng, share link cho bạn bè mỗi người 1 tài khoản độc lập |

---

## ✨ 6 Nhóm Tính Năng "Ăn Tiền" Nhất

### 1. Giao diện trực quan kiểu Shopee / ShopeePay — Không rối mắt
- **Đầu trang màu cam + Thanh gõ nhanh màu trắng:** Mở app là thấy ngay ô nhập thông minh quen thuộc để gõ nhanh (`"cà phê 35k momo"`, `"mua tai nghe 350k thẻ tín dụng"`) hoặc bấm micro đọc tiếng Việt.
- **Thẻ Ví nổi (Floating Wallet Bar):** Nhìn 1 giây thấy ngay **Hôm nay được tiêu bao nhiêu**, bên cạnh là **Tiền mặt & Bank** và **Tổng dư nợ Thẻ & Nợ**.
- **Lưới 8 tiện ích 1-chạm:** `➕ Ghi thu chi` (chọn icon món + chip `20k / 50k / 100k / 250k` không cần gõ chữ), `💳 Sổ Nợ & Thẻ`, `⚡ Duyệt nhanh` (có chấm đỏ báo số tin chờ), `🤝 Chi hộ nhóm`, `💵 Khớp tiền mặt`, `🏦 Ví & Thẻ`, `📥 Xuất Excel`, `📲 Tự động SMS`.

### 2. Tự động bắt thông báo 15+ Ngân hàng & Ví Việt Nam (Remote-Config Parser)
- **Không bao giờ yêu cầu đăng nhập tài khoản ngân hàng của bạn.** App chỉ nhận nội dung chữ của thông báo biến động số dư đẩy về Webhook cá nhân (`whk_...`), tự động lọc bỏ tin nhắn OTP và quảng cáo.
- **Android:** Tải sẵn file cấu hình **MacroDroid JSON 1-chạm** ngay trong app.
- **iPhone (iOS):** Kết nối **Apple Shortcuts Automation** trong 1 phút (khi nhận SMS ngân hàng hoặc chạm Apple Pay).
- **Telegram Bot:** Nhắn tin tự nhiên hoặc *Forward* thẳng tin nhắn ngân hàng vào Bot để ghi sổ và nhận phản hồi số tiền còn được tiêu hôm nay.
- **Kiến trúc `config/bank-parsers.json` tách rời:** Mỗi khi ngân hàng đổi mẫu câu thông báo, chỉ cần sửa JSON cấu hình nóng từ xa mà không cần build hay cài lại ứng dụng!

### 3. Phòng thủ chủ động trước khi tiêu (`Safe-to-Spend` & `Burn Rate`)
Thay vì đợi hết tiền mới báo, app tính toán theo thời gian thực hạn mức an toàn cho riêng ngày hôm nay:

$$\text{Hạn mức hôm nay} = \frac{\text{Thu nhập tháng} - \text{Tiết kiệm} - \text{Hóa đơn cố định} - \text{Quỹ tích lũy} - \text{Kỳ trả góp} - \text{Đã tiêu}}{\text{Số ngày còn lại trong tháng}}$$

- **Tự co giãn thông minh:** Hôm nay lỡ tiêu lố → hạn mức ngày mai tự bóp lại để cứu cuối tháng. Hôm nay tiêu ít → tiền dư tự cộng dồn thưởng cho những ngày sau.
- **Cảnh báo tốc độ đốt tiền (Burn Rate Alert):** Mới ngày 10 của tháng nhưng mục *Cà phê & Trà* đã chạm 80% ngân sách → bật ngay thanh cảnh báo gọn kèm **mức trần mới mỗi ngày** cho 20 ngày còn lại.

### 4. 💳 Sổ Nợ Toàn Diện: Thẻ Tín Dụng • Trả Góp • Nợ Phải Trả • Nợ Phải Thu
- **Thẻ tín dụng chuẩn kế toán:** Quẹt thẻ `450k` mua Shopee → trừ ngay `450k` khỏi tiền được tiêu hôm nay và cộng `+450k` vào **Dư nợ thẻ tín dụng**. Đến ngày thanh toán bấm **Trả sao kê thẻ** → trừ tiền ngân hàng, đưa nợ thẻ về `0đ`, **không tính chi tiêu lần 2**.
- **Quản lý Trả góp (0% hoặc có lãi):** Theo dõi tiến độ từng kỳ (`3/12 kỳ`), tự động khóa phần tiền trả góp hàng tháng ra khỏi quỹ tiêu vặt hằng ngày.
- **Nợ phải trả & Nợ phải thu:** Theo dõi rõ các khoản phải trả (đi vay) và các khoản phải thu (cho vay), ngày hẹn trả, hỗ trợ **thu nợ / trả nợ từng phần** hoặc tất toán 1-chạm mà không làm sai lệch thống kê Thu/Chi.

### 5. Làm sạch dữ liệu 99% (Chống tính trùng & Đa Sổ)
- **Chống trùng thông báo (`Idempotency Dedup Hash`):** Cùng một giao dịch vừa báo qua App ngân hàng vừa báo qua SMS sẽ tự động được gộp làm một.
- **Tự động khớp cặp Chuyển ví (`±15 phút`):** Phát hiện dòng tiền ra ở Ví A và dòng tiền vào cùng mệnh giá ở Ví B để chuyển thành `TRANSFER`.
- **Chi hộ & Hoàn tiền (`Reimbursement Link`):** Khấu trừ trực tiếp các khoản bạn bè chuyển trả vào bill gốc bạn ứng trước.
- **3 Sổ độc lập (`Cá nhân` • `Làm ăn` • `Giữ hộ`):** Tách bạch tuyệt đối tiền cá nhân khỏi tiền buôn bán/dự án hoặc quỹ lớp/quỹ nhóm.

### 6. Duyệt nhanh 60 giây cuối ngày & Khớp tiền mặt cuối tuần
- **Duyệt thẻ nhanh (`Duyệt nhanh`):** Những giao dịch rõ ràng (*Highlands, WinMart, Petrolimex, Grab...*) app tự duyệt 100%. Chỉ những khoản chuyển khoản cá nhân không rõ nội dung mới gom lại cuối ngày để bạn chạm chọn danh mục trong vài giây — **chạm 1 lần, app tự học quy tắc (`Personal Auto-Rule`) cho tất cả những lần sau!**
- **Khớp tiền mặt cuối tuần (`Quick Cash Reconcile`):** Quên ghi vài khoản 5k gửi xe, 10k mua rau? Cuối tuần chỉ cần đếm tiền thực còn trong bóp nhập vào app → phần lệch tự đưa vào *Chi vặt tiền mặt* (chỉ cảnh báo khi vượt `5%` tổng chi tháng).
- **Không giam dữ liệu:** Xuất file **Excel / CSV (chuẩn UTF-8 BOM không lỗi dấu tiếng Việt)** bất cứ lúc nào.

---

## 📋 Danh Sách Đầy Đủ Toàn Bộ Tính Năng (Full Feature Checklist)

Dưới đây là toàn bộ **45+ tính năng đã được lập trình hoàn chỉnh và có sẵn** ngay khi tải về (không phải tính năng "sắp ra mắt"):

### 🟠 A. Giao diện & Trải nghiệm Mobile PWA kiểu Shopee
- [x] **Chuẩn Progressive Web App (PWA) cho cả iPhone & Android:** Cài thẳng ra màn hình chính qua Safari/Chrome (`standalone` full-screen, tối ưu tai thỏ / Dynamic Island, không cần App Store hay CH Play).
- [x] **Phím tắt ngoài màn hình chính (App Shortcuts) & Web Share Target:** Nhấn giữ icon app mở thẳng *Ghi nhanh* / *Duyệt nhanh*, hoặc bấm *Share* đoạn văn bản từ app khác đẩy thẳng vào Sổ Thu Chi.
- [x] **Thanh Cam Shopee + Ô Nhập Trắng đầu trang:** Mở app là gõ câu tự nhiên, dán SMS ngân hàng hoặc bấm micro nói được ngay trong 1 chạm.
- [x] **Thẻ Ví Nổi kiểu ShopeePay:** Hiển thị trực quan 3 chỉ số sống còn: **Hôm nay được tiêu**, **Tổng tiền các ví (Tiền mặt & Bank)**, và **Tổng Dư nợ Thẻ & Nợ**, kèm nút `ⓘ` xem bảng diễn giải công thức chi tiết.
- [x] **Lưới 8 Tiện Ích 1-Chạm có chấm đỏ thông báo (Badges):** `➕ Ghi thu chi`, `💳 Sổ Nợ & Thẻ`, `⚡ Duyệt nhanh`, `🤝 Chi hộ nhóm`, `💵 Khớp tiền mặt`, `🏦 Ví & Thẻ`, `📥 Xuất Excel`, `📲 Tự động SMS`.
- [x] **Bảng Ghi Thu Chi Thủ Công 2-Chạm (`➕ Ghi thu chi`):** Dành cho người không thích gõ chữ — chọn Thu/Chi, chạm chip số tiền nhanh (`20k`, `35k`, `50k`, `100k`, `200k`, `500k`), chọn icon danh mục trực quan và chọn ví.
- [x] **Thanh lọc gạch chân cam (`Tất cả | Khoản chi | Khoản thu | Chi hộ | Chuyển ví`):** Tra cứu tức thì từng nhóm dòng tiền ngay trên Trang chủ.
- [x] **Ghi thu chi khi mất mạng (`Offline Quick-Add Queue`):** Ở hầm gửi xe hoặc thang máy không có 4G/Wifi vẫn ghi chi tiêu bình thường, tự động đồng bộ ngầm lên server ngay khi có mạng lại.

### ⚡ B. Thu thập Tự động "Nhập Liệu Bằng 0" (Zero-Friction Capture)
- [x] **Remote-Config Parsing Engine cho 15+ Ngân hàng, Ví & Thẻ tín dụng VN:** Đọc tự động thông báo App & SMS của *Vietcombank, Techcombank, MB Bank, ACB, BIDV, VietinBank, VPBank, TPBank, Sacombank, VIB, Timo, Cake, MoMo, ZaloPay, ShopeePay & Thẻ tín dụng Visa/Mastercard*.
- [x] **Bộ bắt dự phòng đa năng (`Generic VN Balance Fallback`):** Tự nhận diện biến động `+/- VND/đ` ngay cả với ngân hàng chưa có profile riêng hoặc vừa đổi nhẹ mẫu câu.
- [x] **Tự động cập nhật số dư thực tế của ví:** Trích xuất luôn dòng `SD / Số dư cuối` trong tin nhắn ngân hàng để tự hiệu chỉnh số dư tài khoản khớp 100% thực tế.
- [x] **Cập nhật nóng mẫu tin nhắn từ xa (`Hot-Reload Remote Config`):** Cho phép sửa JSON hoặc đồng bộ từ URL cấu hình từ xa mà không cần build lại code hay cài lại app.
- [x] **Trình xuất file cấu hình Android MacroDroid 1-Chạm:** Tự sinh file `.json` điền sẵn đường dẫn server, khóa `whk_...` của riêng người dùng, danh sách package ngân hàng và **bộ lọc tự động loại bỏ tin nhắn mã OTP / quảng cáo**.
- [x] **Cổng Webhook đa định dạng cho iPhone (`Apple Shortcuts`):** Hỗ trợ nhận JSON, Form-urlencoded và Plain Text từ *Shortcuts Automation* (SMS biến động số dư / Apple Pay), trả về ngay câu tóm tắt số tiền còn được tiêu trong ngày.
- [x] **Telegram Bot hai chiều:** Ghép đôi tài khoản bằng mã 6 số (`/start 123456`), chat câu tự nhiên để ghi sổ, *Forward* tin nhắn ngân hàng vào Bot, và gõ `/homnay` để kiểm tra hạn mức tiêu còn lại.
- [x] **NLP Tiếng Việt Offline siêu tốc (`0ms`, miễn phí 100%):** Hiểu mọi cách gõ tiền Việt & tiếng lóng (`45k`, `45.5k`, `60 cành`, `45 nghìn`, `45 ngàn`, `5 xị`, `2 lít`, `1tr2`, `3tr500k`, `25 củ`, `"trà đá 10"`), tự bóc tách ví (`tiền mặt/tm/bóp`, `momo`, `vcb`, `tcb`, `mb`, `thẻ tín dụng/quẹt thẻ/visa`...) và ngữ cảnh *Thu nhập / Chi hộ / Hoàn tiền / Chuyển ví*.
- [x] **Nhập bằng Giọng nói Tiếng Việt (`vi-VN`)** trực tiếp qua micro trình duyệt.
- [x] **Hybrid AI Fallback (Tùy chọn):** Có sẵn ô cắm **Gemini API Key** cá nhân để bóc tách các đoạn ghi chú đa tầng phức tạp khi cần.
- [x] **Phòng Giả Lập Thông Báo Ngân Hàng 1-Chạm & Parser Sandbox:** Bắn thử 5 kịch bản biến động thực tế và dán thử SMS bất kỳ để kiểm tra kết quả bóc tách ngay trên giao diện.

### 🧹 C. Làm sạch Số liệu & Chống Méo Dòng Tiền (Data Cleaning Engine)
- [x] **Chặn trùng lặp thông báo (`Idempotency Dedup Hash`):** Giao dịch báo đồng thời qua cả App Push và SMS chỉ được ghi đúng 1 lần duy nhất.
- [x] **Tự động khớp cặp Chuyển khoản nội bộ (`±15 phút`):** Chuyển tiền giữa các tài khoản ngân hàng hoặc nạp ví điện tử cùng số tiền tự động ghép cặp thành `TRANSFER` (`0đ` Chi tiêu, `0đ` Thu nhập).
- [x] **Chuyển đổi Chuyển ví 1-Chạm:** Cho phép đánh dấu thủ công một giao dịch là chuyển ví nội bộ (tùy chọn tự sinh bút toán đối ứng sang ví đích).
- [x] **Quản lý Chi hộ & Khấu trừ Hoàn tiền (`Reimbursement Link`):** Đánh dấu khoản ứng tiền ăn/chơi nhóm, gắn nhiều khoản bạn bè chuyển trả vào bill gốc để tự tính **Chi tiêu thực ròng (`Net`)** và xóa thu nhập ảo (hỗ trợ gỡ liên kết bất kỳ lúc nào).
- [x] **Tự động gợi ý khoản Chi hộ đang chờ thu** mỗi khi phát hiện giao dịch nhận tiền mới.
- [x] **Tự học quy tắc cá nhân (`Personal Auto-Rules`):** Chạm duyệt 1 lần cho chủ trọ / người nhận quen / từ khóa riêng → từ lần thứ 2 trở đi tự động phân loại chính xác 100% (theo STK người nhận, từ khóa hoặc khung giờ + khoảng tiền).
- [x] **Từ điển 150+ Thương hiệu & Đời sống Việt Nam + Đoán theo Giờ ăn:** Tự nhận diện Highlands, Phúc Long, Katinat, Phở, Cơm tấm, Petrolimex, Xanh SM, Grab, WinMart, Bách Hóa Xanh, Shopee, Long Châu, EVN, Netflix... và tự gợi ý *Ăn sáng / Ăn trưa* theo khung giờ giao dịch.
- [x] **Tách cứng 3 Không gian Tài chính (`Multi-Workspace`):** Gồm **Sổ Cá nhân**, **Sổ Làm ăn / Dự án**, **Sổ Giữ hộ / Thu hộ** — tự định tuyến theo số tài khoản ngân hàng để tiền kinh doanh hoặc quỹ giữ hộ không bao giờ làm sai lệch hạn mức tiêu cá nhân.

### 🛡️ D. Phòng thủ Chủ động Trước Khi Tiêu (Proactive Control)
- [x] **Công thức `Hôm nay được tiêu` (`Safe-to-Spend`) thời gian thực:** Lấy Thu nhập tháng trừ trước *Tiết kiệm cố định*, *Hóa đơn định kỳ*, *Quỹ chìm*, *Kỳ trả góp tháng* và *Đã tiêu ròng*, sau đó chia đều cho số ngày còn lại trong tháng.
- [x] **Tự co giãn hạn mức ngày mai:** Tính sẵn hạn mức dự kiến của ngày mai ngay trên màn hình để tạo phản xạ dừng tiêu khi sắp vượt ngưỡng, hoặc thưởng cộng dồn khi hôm nay tiết kiệm.
- [x] **Quỹ chìm tự động (`Sinking Funds`) & Hóa đơn cố định:** Chia nhỏ các khoản chi lớn định kỳ theo năm/quý (bảo dưỡng xe, Lễ Tết, đóng thuế, học phí, đám cưới) thành khoản trích ảo hàng tháng kèm thanh tiến độ tích lũy.
- [x] **Cảnh báo tốc độ đốt tiền (`Burn Rate Alert`):** Đặt trần tháng cho từng danh mục; tự động cảnh báo khi tốc độ tiêu vượt tiến độ ngày trong tháng, tính ngày dự kiến cháy túi và **mức trần mới/ngày** cần giữ.

### 💳 E. Sổ Nợ Toàn Diện: Thẻ Tín Dụng • Trả Góp • Nợ Phải Trả • Nợ Phải Thu
- [x] **Quản lý Thẻ tín dụng không tính chi tiêu 2 lần:** Ghi nhận hạn mức thẻ, ngày chốt sao kê, ngày hạn thanh toán; quẹt thẻ tự tính vào chi tiêu hôm nay và tăng **Dư nợ thẻ**; bấm **Trả sao kê thẻ** từ tài khoản ngân hàng tự ghi nhận là `Chuyển ví (0đ chi lần 2)`.
- [x] **Quản lý Trả góp (`0%` hoặc có lãi):** Theo dõi tổng tiền, số kỳ đã đóng (`3/12 kỳ`), dư nợ còn lại; **tự động khóa tiền trả góp hàng tháng ra khỏi `Hôm nay được tiêu`**; bấm **Đóng kỳ tháng này** 1-chạm.
- [x] **Sổ Nợ phải trả (Đi vay) & Sổ Nợ phải thu (Cho vay):** Quản lý danh sách người vay/chủ nợ, hạn trả, ghi chú, tổng hợp tổng **Nợ phải trả** & tổng **Nợ phải thu**.
- [x] **Thu nợ / Trả nợ từng phần hoặc tất toán 1-Chạm:** Tự động cộng/trừ số dư ví thực tế dưới dạng dòng tiền thanh toán nợ mà không làm méo báo cáo Thu nhập hay Chi tiêu sinh hoạt.

### ⚡ F. Đối soát 60 Giây & Mở Cổng Dữ Liệu
- [x] **Duyệt nhanh cuối ngày kiểu Tinder (`Swipe Review`):** Kéo thẻ sang phải để chốt (& tự học luật), kéo sang trái để bỏ qua tin rác, chuyển thành Chuyển ví hoặc gắn trả bill Chi hộ ngay trên thẻ kèm đồng hồ bấm giây.
- [x] **Khớp tiền mặt cuối tuần (`Quick Cash Reconcile`):** Nhập tiền thực đếm trong bóp → tự đưa phần hụt vào *Chi vặt không định danh* và lưu lịch sử đối soát.
- [x] **Radar cảnh báo thất thoát tiền mặt `> 5%`:** Tự động báo động khi tổng tiền mặt thất thoát không rõ lý do vượt quá 5% tổng chi tiêu tháng.
- [x] **Xuất Excel / CSV chuẩn `UTF-8 BOM`:** Tải toàn bộ dữ liệu giao dịch (cả số gốc lẫn số thực tiêu Net) mở trực tiếp trên Excel & Google Sheets giữ nguyên 100% dấu tiếng Việt.

### 🔐 G. Đa Người Dùng, Bảo Mật & Tự Host Chia Sẻ Cho Nhóm Bạn
- [x] **Đa tài khoản trên cùng 1 Server (`Multi-User Isolation`):** Chia sẻ 1 đường link cho cả gia đình hoặc hội bạn cùng dùng, mỗi người tự đăng ký tài khoản riêng, dữ liệu cô lập tuyệt đối 100%.
- [x] **Quyền Chủ nhóm (`Owner`) & Mã mời nội bộ (`Invite Code`):** Giới hạn chỉ những ai có link kèm mã mời mới tạo được tài khoản trên server riêng của bạn.
- [x] **Bảo mật chuẩn sản phẩm tài chính:** Mật khẩu băm `scrypt` + chống timing attack, token ký `HMAC-SHA256` (`HTTP-Only Cookie` + `Bearer`), nút **Đổi khóa Webhook (`Rotate Key`)** tức thì khi cần, và tuyệt đối không yêu cầu mật khẩu/tài khoản ngân hàng.
- [x] **Chế độ Nạp dữ liệu mẫu 1-Chạm:** Trải nghiệm đầy đủ mọi biểu đồ, thẻ chờ duyệt, chi hộ và sổ nợ ngay trong 5 giây sau khi cài đặt.
- [x] **Đóng gói Docker Single-Container + SQLite WAL:** Không phụ thuộc dịch vụ ngoài, chạy tốn cực ít RAM, sao lưu toàn bộ hệ thống chỉ bằng cách copy đúng 1 file `.db`.

---

## 🏗️ Kiến trúc Kỹ thuật

```mermaid
flowchart LR
    subgraph Capture["Nguồn Thu Thập Tự Động"]
        A1["Android: MacroDroid Webhook"]
        A2["iPhone: Apple Shortcuts"]
        A3["Telegram Bot / Thanh Nhập 2s"]
    end

    subgraph Core["Node.js + TypeScript Engine"]
        B1["Remote-Config Bank Parser (15+ NH/Ví/Thẻ)"]
        B2["Offline Vietnamese NLP + Optional Gemini AI"]
        B3["Anti-Double Counting + Auto-Rule + Sổ Nợ"]
    end

    subgraph Data["Lưu Trữ Độc Lập"]
        C1[("SQLite WAL (1 file duy nhất, cô lập đa người dùng)")]
    end

    subgraph Client["Mobile-First PWA (iPhone & Android)"]
        D1["Giao diện kiểu Shopee • Hôm nay được tiêu • Duyệt 60s"]
    end

    A1 --> B1
    A2 --> B1
    A3 --> B2
    B1 --> B3
    B2 --> B3
    B3 --> C1
    C1 --> D1
```

- **Frontend:** React 19 + TypeScript + Vite + Vanilla CSS Design System + PWA (`manifest.webmanifest` + Service Worker + Offline Quick-Add Queue + Web Speech API `vi-VN`).
- **Backend:** Node.js 22 + Express + TypeScript + `better-sqlite3` (chế độ WAL tốc độ cao, không cần cài PostgreSQL/MySQL cồng kềnh, backup chỉ cần copy 1 file `.db`).
- **Multi-user Ready:** Hỗ trợ nhiều tài khoản trên cùng 1 server với `INVITE_CODE` tùy chọn — cực kỳ lý tưởng để tự host 1 lần rồi chia sẻ link cho người thân và hội bạn thân cùng sử dụng.

---

## 🚀 Cài đặt & Chạy ngay trong 60 giây

### Cách 1: Chạy bằng Docker Compose (Khuyên dùng cho VPS / Home Server)

Chỉ cần máy có Docker, chạy đúng 3 dòng lệnh:

```bash
git clone https://github.com/hungprodn4-droid/so-thu-chi.git
cd so-thu-chi
AUTH_SECRET="$(openssl rand -hex 32)" docker compose up -d --build
```

Mở trình duyệt tại `http://localhost:3000` (hoặc trỏ tên miền `https://` qua Cloudflare Tunnel / Nginx / Caddy). Toàn bộ dữ liệu SQLite được lưu bền vững trong thư mục `./data`.

> **Mẹo khi share cho bạn bè:** Đặt thêm biến `INVITE_CODE="BANBE2026"` trong `docker-compose.yml` (hoặc chỉnh trực tiếp trong giao diện Quản trị của tài khoản đầu tiên) để chỉ những ai có mã mời mới tạo được tài khoản trên server của bạn!

### Cách 2: Chạy trực tiếp bằng Node.js (v22+)

```bash
git clone https://github.com/hungprodn4-droid/so-thu-chi.git
cd so-thu-chi
cp .env.example .env

npm install
npm run build
npm run start
```

Chạy chế độ phát triển (Hot-reload cả API lẫn giao diện):

```bash
npm run dev
```

### Cách 3: Deploy miễn phí lên Cloud (Railway / Render / Fly.io / Koyeb)

Dự án đã đóng gói sẵn `Dockerfile` chạy chung cả API lẫn giao diện PWA trên **1 cổng duy nhất (`PORT=3000`)**:
1. Fork repo này về tài khoản GitHub của bạn.
2. Tạo Web Service mới trên **Railway.app**, **Render.com**, hoặc **Fly.io** từ repo vừa fork.
3. Gắn một Persistent Volume vào đường dẫn `/app/data` (để giữ file SQLite khi deploy bản mới) và đặt biến môi trường `AUTH_SECRET`.
4. Bấm **Deploy** → Nhận ngay đường link `https://...` để cài lên điện thoại!

---

## 📱 Cài lên Điện thoại (iPhone & Android) & Bật Tự đọc Tin nhắn

Sau khi có đường link `https://` của riêng bạn:

### Bước 1: Cài ra màn hình chính như App thật (Không cần App Store / APK)
- **Trên Android:** Mở link bằng **Chrome** → bấm dấu **3 chấm (⋮)** góc trên bên phải → chọn **Cài đặt ứng dụng (Install app)**.
- **Trên iPhone:** Mở link bằng **Safari** → bấm nút **Chia sẻ (Share)** ở thanh dưới → chọn **Thêm vào MH chính (Add to Home Screen)**.

### Bước 2: Bật tự động ghi sổ khi có biến động số dư
1. Mở app **Sổ Thu Chi** → vào tab **👤 Tiện ích**.
2. **Nếu dùng Android:** Bấm nút **Tải file cấu hình MacroDroid** (file đã điền sẵn URL và khóa `whk_...` riêng của tài khoản bạn, theo dõi đủ 15+ ngân hàng & ví VN, tự loại trừ mã OTP) → Mở app MacroDroid import vào là chạy ngầm 24/7!
3. **Nếu dùng iPhone:** Vào app *Phím tắt (Shortcuts)* → *Tự động hóa* → Khi nhận *Tin nhắn* (chứa chữ `VND` hoặc `SD`) hoặc khi chạm *Ví (Apple Pay)* → Gọi `POST` tới đường dẫn Webhook hiển thị trong tab *Tiện ích*.
4. **Telegram Bot (Tùy chọn):** Điền `TELEGRAM_BOT_TOKEN` từ `@BotFather`, lấy mã 6 số trong app và nhắn `/start <mã_6_số>` để chat thu chi mọi lúc mọi nơi.

---

## 🏦 Danh sách Ngân hàng & Ví điện tử Việt Nam hỗ trợ sẵn

Cấu hình nằm tại [`config/bank-parsers.json`](./config/bank-parsers.json) (kèm bộ bắt dự phòng thông minh cho các ngân hàng khác):

| Nhóm | Đơn vị hỗ trợ sẵn |
| :--- | :--- |
| **Ngân hàng thương mại** | Vietcombank (`VCB`), Techcombank (`TCB`), MB Bank (`MB`), ACB, BIDV, VietinBank (`iPay`), VPBank (`NEO`), TPBank, Sacombank, VIB (`MyVIB`) |
| **Ngân hàng số** | Timo, Cake by VPBank |
| **Ví điện tử** | MoMo, ZaloPay, ShopeePay |
| **Thẻ tín dụng** | Tin nhắn quẹt thẻ / thanh toán online Visa, Mastercard, Thẻ tín dụng nội địa & quốc tế |

*Ngân hàng của bạn có mẫu tin nhắn mới? Bạn có thể dán thử ngay trong mục **Remote Bank Parser Engine (Dry-Run)** ở tab **Tiện ích** để kiểm tra kết quả bóc tách trực tiếp!*

---

## 🧪 Kiểm thử & Phát triển

Bộ kiểm thử tự động (`vitest` + `supertest`) kiểm tra toàn diện từ parser ngân hàng, xử lý tiếng Việt có dấu, khớp cặp chuyển khoản nội bộ, khấu trừ chi hộ, toán học `Safe-to-Spend`, trả sao kê thẻ tín dụng không tính đúp cho tới cô lập dữ liệu đa người dùng:

```bash
npm test
npm run build
```

---

## 🤝 Giấy phép & Đóng góp

Dự án được phát hành hoàn toàn miễn phí dưới giấy phép **[MIT License](./LICENSE)**.

Mọi đóng góp từ cộng đồng đều được chào đón nồng nhiệt — đặc biệt là:
- Bổ sung mẫu Regex thông báo mới của các ngân hàng/thẻ tín dụng Việt Nam vào [`config/bank-parsers.json`](./config/bank-parsers.json).
- Bổ sung từ khóa thương hiệu/đời sống Việt Nam vào từ điển phân loại tự động.
- Mở rộng các tính năng mới (OCR tách hóa đơn siêu thị, Radar phát hiện gói đăng ký quên hủy, Đồng bộ Google Sheets...).

Nếu thấy **Sổ Thu Chi** hữu ích cho túi tiền của bạn, đừng quên tặng dự án một ngôi sao **⭐ Star** trên GitHub để nhiều anh em Việt Nam cùng biết tới và sử dụng nhé!
