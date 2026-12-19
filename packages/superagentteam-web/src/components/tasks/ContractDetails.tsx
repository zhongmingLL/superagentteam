import type { EntrustedWorkV1 } from "@superagentteam/shared/types";

import { CONTRACT_STATE_LABELS } from "@/domains/tasks/labels";

/** F098: contract-task summary shown on the thread task card and global tasks page. */
export function ContractDetails({ taskId, contract }: { taskId: string; contract: EntrustedWorkV1 }) {
	return (
		<div className="st-task-contract" data-testid={`task-contract-info-${taskId}`}>
			<div className="st-task-contract-head">
				<span className={`st-pr-chip is-contract-${contract.closure.state}`}>
					{CONTRACT_STATE_LABELS[contract.closure.state]}
				</span>
				{contract.developmentScope ? (
					<span className="st-task-feature">
						{contract.developmentScope.featureRef} · {contract.developmentScope.phaseKey}
					</span>
				) : null}
				<span className="st-task-contract-rev">合同 r{contract.revision}</span>
			</div>
			<p className="st-task-contract-line">
				<strong>交付：</strong>
				{contract.intendedOutcome}
			</p>
			<p className="st-task-contract-line">
				<strong>验收：</strong>
				{contract.closure.condition} → {contract.closure.expectedSignal}
			</p>
			{contract.progress ? (
				<p className="st-task-contract-line">
					<strong>进度：</strong>
					{contract.progress.summary}
					{contract.progress.nextStep ? ` → ${contract.progress.nextStep}` : ""}
					{contract.progress.blockerReason ? ` · 阻塞：${contract.progress.blockerReason}` : ""}
				</p>
			) : null}
			{contract.artifactRefs.length > 0 ? (
				<p className="st-task-contract-line">
					<strong>产物：</strong>
					{contract.artifactRefs.join(" · ")}
				</p>
			) : null}
			{contract.closure.evidenceRefs.length > 0 ? (
				<p className="st-task-contract-line">
					<strong>证据：</strong>
					{contract.closure.evidenceRefs.join(" · ")}
				</p>
			) : null}
			{contract.closure.disposition?.reason ? (
				<p className="st-task-contract-line">
					<strong>处置：</strong>
					{contract.closure.disposition.reason}
				</p>
			) : null}
		</div>
	);
}
