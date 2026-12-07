import { ApiError, authenticated, reply } from "@/lib/http";
import { id } from "@/lib/inputs";
import { taskStatus } from "@/lib/store";

export const runtime = "nodejs";
export const GET = (request: Request, { params }: { params: Promise<{ id: string }> }) => authenticated(request, async (user) => {
  const [task] = await taskStatus(user.id, [id.parse((await params).id)]);
  if (!task) throw new ApiError(404, "Không tìm thấy dữ liệu này.");
  return reply({ task });
});
