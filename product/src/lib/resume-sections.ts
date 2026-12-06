import type { Claim, ResumeBullet } from "./contracts";

const labels: Record<string, [string, string]> = {
  experience: ["Kinh nghiệm", "Experience"],
  project: ["Dự án", "Projects"],
  education: ["Học vấn", "Education"],
  skill: ["Kỹ năng", "Skills"],
  certification: ["Chứng chỉ", "Certifications"],
  language: ["Ngôn ngữ", "Languages"],
  achievement: ["Thành tích", "Achievements"],
  other: ["Thông tin khác", "Other information"],
};

export function resumeSections(bullets: ResumeBullet[], claims: Claim[], language: "vi" | "en") {
  const confirmed = new Map(claims.filter(({ confirmed }) => confirmed).map((claim) => [claim.id, claim]));
  const sections = new Map<string, ResumeBullet[]>();
  for (const bullet of bullets) {
    const kind = bullet.claimIds.map((id) => confirmed.get(id)).find((claim) => claim?.text === bullet.text)?.kind ?? "other";
    const section = Object.hasOwn(labels, kind) ? kind : "other";
    const group = sections.get(section);
    if (group) group.push(bullet);
    else sections.set(section, [bullet]);
  }
  return [...sections].map(([kind, entries]) => ({ kind, heading: labels[kind][language === "vi" ? 0 : 1], entries }));
}
