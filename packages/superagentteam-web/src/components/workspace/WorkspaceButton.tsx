import { Icon } from "@/components/ui/Icon";
import { useWorkspaceStore } from "@/domains/workspace/store";

export function WorkspaceButton({ threadId }: { threadId?: string }) {
	const open = useWorkspaceStore((state) => state.threadId === threadId && state.open);
	const toggle = useWorkspaceStore((state) => state.toggle);
	if (!threadId) return null;
	return (
		<button
			type="button"
			className="st-icon-button"
			aria-label={open ? "关闭 Workspace" : "打开 Workspace"}
			aria-pressed={open}
			onClick={() => toggle(threadId)}
		>
			<Icon name="folder" size={16} />
		</button>
	);
}
