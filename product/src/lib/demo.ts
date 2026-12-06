import type { JobInput, ProfileInput } from "./inputs";
import type { ApplicationStatus } from "./contracts";

export const demoProfile: ProfileInput = {
  displayName: "Nguyễn Minh Anh", email: "minh.anh@example.invalid", phone: "", location: "TP. Hồ Chí Minh",
  headline: "Frontend Developer", targetRole: "Frontend Engineer", workPreference: "Hybrid hoặc Remote",
  salaryExpectation: "25–35 triệu VND/tháng", links: "",
  claims: [
    ["experience", "Phát triển giao diện React và TypeScript cho ứng dụng quản lý đơn hàng tại Công ty Mẫu Sông Sài Gòn."],
    ["experience", "Tham gia làm việc với nhóm thiết kế để cải thiện khả năng truy cập bằng bàn phím."],
    ["project", "Xây dựng ứng dụng danh sách sách bằng React và tích hợp API REST."],
    ["education", "Tốt nghiệp ngành Công nghệ thông tin tại Đại học Mẫu Phương Nam."],
    ["skill", "Sử dụng React và TypeScript trong công việc."],
    ["skill", "Viết kiểm thử giao diện với Playwright."],
    ["language", "Tiếng Việt là ngôn ngữ chính."],
    ["language", "Đọc tài liệu kỹ thuật bằng tiếng Anh."],
  ].map(([kind, text], index) => ({ id: `demo-${index + 1}`, kind, text, source: "user_stated", confirmed: true })),
};

export const demoJobs: (JobInput & { status: ApplicationStatus })[] = [
  { title: "Frontend Engineer", company: "Lotus Labs (mẫu)", description: "Phát triển giao diện sản phẩm với React và TypeScript. Yêu cầu biết tích hợp API REST. Ưu tiên kinh nghiệm kiểm thử với Playwright.", locationRaw: "TP. Hồ Chí Minh", workMode: "Hybrid", salaryRaw: "30–40 triệu VND/tháng", url: "", status: "Preparing" },
  { title: "React Developer", company: "Mekong Studio (mẫu)", description: "Duy trì giao diện React cho sản phẩm thương mại điện tử. Làm việc cùng nhóm thiết kế và kỹ thuật.", locationRaw: "Đà Nẵng", workMode: "Remote", salaryRaw: "Up to 35 triệu", url: "", status: "Saved" },
  { title: "Frontend Developer", company: "Bamboo Systems (mẫu)", description: "Phát triển các thành phần giao diện có khả năng truy cập. Biết TypeScript và viết kiểm thử tự động.", locationRaw: "Hà Nội", workMode: "Hybrid", salaryRaw: "Thỏa thuận", url: "", status: "Interview" },
  { title: "UI Engineer", company: "Saola Software (mẫu)", description: "Xây dựng hệ thống thành phần UI bằng React và phối hợp với nhóm thiết kế trải nghiệm người dùng.", locationRaw: "TP. Hồ Chí Minh", workMode: "Onsite", salaryRaw: "25–35 triệu VND/tháng", url: "", status: "Applied" },
  { title: "Product Engineer", company: "Sông Hàn Tech (mẫu)", description: "Xây dựng giao diện ứng dụng web và tích hợp API. Ưu tiên kinh nghiệm với TypeScript.", locationRaw: "Đà Nẵng", workMode: "Hybrid", salaryRaw: "Thỏa thuận", url: "", status: "Saved" },
];
