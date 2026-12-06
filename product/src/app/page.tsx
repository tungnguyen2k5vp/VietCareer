import WorkspaceApp from "@/components/workspace";
import { signupMode, recoveryConfigured } from "@/lib/auth-policy";
export const dynamic = "force-dynamic";
export default function Home() { return <WorkspaceApp signupMode={signupMode()} recoveryAvailable={recoveryConfigured()} />; }
