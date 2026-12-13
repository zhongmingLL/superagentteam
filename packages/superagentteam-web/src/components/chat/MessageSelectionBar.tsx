import { Icon, type IconName } from "@/components/ui/Icon";
import type { SelectionExportFormat } from "@/lib/message-selection-export";

export type SelectionBusy = SelectionExportFormat | "forward" | null;

export interface MessageSelectionBarProps {
	count: number;
	busy: SelectionBusy;
	error: string | null;
	onExport(format: SelectionExportFormat): void;
	onForward(): void;
	onCancel(): void;
}

interface SelectionAction {
	key: "md" | "txt" | "png" | "forward" | "cancel";
	label: string;
	busyLabel?: string;
	icon: IconName;
}

const ACTIONS: readonly SelectionAction[] = [
	{ key: "md", label: "文档", busyLabel: "导出中", icon: "file" },
	{ key: "txt", label: "文本", busyLabel: "导出中", icon: "edit" },
	{ key: "png", label: "长图", busyLabel: "生成中", icon: "image" },
	{ key: "forward", label: "转发", busyLabel: "转发中", icon: "cross" },
	{ key: "cancel", label: "取消", icon: "close" },
];

export function MessageSelectionBar({ count, busy, error, onExport, onForward, onCancel }: MessageSelectionBarProps) {
	const run = (key: SelectionAction["key"]): void => {
		if (key === "cancel") {
			onCancel();
			return;
		}
		if (key === "forward") {
			onForward();
			return;
		}
		onExport(key);
	};

	return (
		<section className="st-selection-bar" data-testid="message-selection-bar" aria-label="消息多选操作">
			<strong>已选 {count} 条</strong>
			{error ? (
				<span className="st-selection-error" role="alert">
					{error}
				</span>
			) : null}
			<div className="st-selection-actions">
				{ACTIONS.map((action) => {
					const disabled = action.key !== "cancel" && (busy !== null || count === 0);
					const busyLabel = busy === action.key ? action.busyLabel : undefined;
					return (
						<button
							key={action.key}
							type="button"
							className={action.key === "cancel" ? "is-ghost" : undefined}
							aria-label={action.label}
							title={action.label}
							disabled={disabled}
							onClick={() => run(action.key)}
						>
							<Icon name={action.icon} size={15} />
							<span>{busyLabel ?? action.label}</span>
						</button>
					);
				})}
			</div>
		</section>
	);
}
