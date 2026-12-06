export const messages = {
  vi: { overview: "Tổng quan", catalog: "Khám phá việc làm", profile: "Hồ sơ của tôi", jobs: "Công việc đã lưu", documents: "CV & thư ứng tuyển", tracker: "Theo dõi ứng tuyển", interview: "Luyện phỏng vấn", settings: "Cài đặt" },
  en: { overview: "Overview", catalog: "Explore jobs", profile: "My profile", jobs: "Saved jobs", documents: "Resumes & letters", tracker: "Applications", interview: "Interview preparation", settings: "Settings" }
};
export const displayDate = (value: string, full = false) => new Intl.DateTimeFormat("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", day: "2-digit", month: "2-digit", ...(full ? { year: "numeric" } : {}) }).format(new Date(value));
