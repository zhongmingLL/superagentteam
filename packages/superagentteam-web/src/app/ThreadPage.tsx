import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import type { ApprovalItem, ThreadProposalOverrides } from "@superagentteam/shared/types";

import { Composer } from "@/components/chat/Composer";
import { MessageList } from "@/components/chat/MessageList";
import type { RichBlockGroupAnswerInput, RichBlockResponseInput } from "@/components/chat/RichBlocks";
import { ExecutionRow } from "@/components/a2a/ExecutionRow";
import { HoldCard } from "@/components/holds/HoldCard";
import { CreateTaskFromMessageDialog } from "@/components/tasks/CreateTaskFromMessageDialog";
import { RightRail } from "@/components/layout/RightRail";
import { useA2AStore } from "@/domains/a2a/store";
import { useAgentStore } from "@/domains/agent/store";
import type { MessageView } from "@/domains/chat/api";
import { useChatStore } from "@/domains/chat/store";
import { useApprovalsStore } from "@/domains/approvals/store";
import type { ChangeTopic } from "@/domains/events/client";
import { useExecutionStore } from "@/domains/events/execution-store";
import { useEventStore } from "@/domains/events/store";
import { useThreadEvents } from "@/domains/events/use-thread-events";
import type { HoldView } from "@/domains/holds/api";
import { useHoldsStore } from "@/domains/holds/store";
import { useThreadStore } from "@/domains/thread/store";
import { useTasksStore } from "@/domains/tasks/store";
import { trajectoryApi } from "@/domains/trajectory/api";
import { workflowSopApi } from "@/domains/workflow-sop/api";
import { previewApi } from "@/domains/preview/api";
import { workspaceApi } from "@/domains/workspace/api";
import { useWorkspaceStore } from "@/domains/workspace/store";
import { usePolling } from "@/lib/polling";
import { onWorkspaceOpen } from "@/lib/workspace-events";

const EMPTY_HOLDS: HoldView[] = [];
const EMPTY_APPROVALS: ApprovalItem[] = [];

export function ThreadPage() {
	const { threadId } = useParams<{ threadId: string }>();
	const navigate = useNavigate();
	const [searchParams, setSearchParams] = useSearchParams();
	const focusMessageId = searchParams.get("message");
	const paneParam = searchParams.get("pane");
	const detail = useThreadStore((state) => state.detail);
	const threadList = useThreadStore((state) => state.threads);
	const listThread = useThreadStore((state) => state.threads.find((item) => item.id === threadId));
	const listStatus = useThreadStore((state) => state.status);
	const detailStatus = useThreadStore((state) => state.detailStatus);
	const detailError = useThreadStore((state) => state.detailError);
	const loadDetail = useThreadStore((state) => state.loadDetail);

	const messages = useChatStore((state) => state.messages);
	const chatThreadId = useChatStore((state) => state.threadId);
	const chatStatus = useChatStore((state) => state.status);
	const chatError = useChatStore((state) => state.error);
	const hasMore = useChatStore((state) => state.hasMore);
	const loadingOlder = useChatStore((state) => state.loadingOlder);
	const followingLatest = useChatStore((state) => state.followingLatest);
	const offlineSnapshot = useChatStore((state) => state.offlineSnapshot);
	const pendingUserMessages = useChatStore((state) => state.pendingUserMessages);
	const loadLatest = useChatStore((state) => state.loadLatest);
	const loadOlder = useChatStore((state) => state.loadOlder);
	const loadMessageDetail = useChatStore((state) => state.loadMessageDetail);
	const resumeLatest = useChatStore((state) => state.resumeLatest);
	const refresh = useChatStore((state) => state.refresh);
	const send = useChatStore((state) => state.send);
	const deleteMessage = useChatStore((state) => state.deleteMessage);
	const replyTo = useChatStore((state) => state.replyTo);
	const setReplyTo = useChatStore((state) => state.setReplyTo);
	const respondToRichBlock = useChatStore((state) => state.respondToRichBlock);
	const respondToRichBlockGroup = useChatStore((state) => state.respondToRichBlockGroup);
	const threadApprovals = useApprovalsStore((state) =>
		state.threadId === threadId ? state.threadApprovals : EMPTY_APPROVALS,
	);
	const loadThreadApprovals = useApprovalsStore((state) => state.loadThread);
	const decideApproval = useApprovalsStore((state) => state.decide);
	const requestRevisionApproval = useApprovalsStore((state) => state.requestRevision);
	const reset = useChatStore((state) => state.reset);
	const a2aThreadId = useA2AStore((state) => state.threadId);
	const a2aQueue = useA2AStore((state) => state.queue);
	const a2aLive = useA2AStore((state) => state.live);
	const a2aDrafts = useA2AStore((state) => state.drafts);
	const a2aCap = useA2AStore((state) => state.cap);
	const a2aStatus = useA2AStore((state) => state.status);
	const a2aError = useA2AStore((state) => state.error);
	const loadA2A = useA2AStore((state) => state.load);
	const refreshA2A = useA2AStore((state) => state.refresh);
	const retryInvocation = useA2AStore((state) => state.retryInvocation);
	const cancelAgent = useA2AStore((state) => state.cancelAgent);
	const steerQueue = useA2AStore((state) => state.steerQueue);
	const removeQueueEntry = useA2AStore((state) => state.removeQueueEntry);
	const clearQueue = useA2AStore((state) => state.clearQueue);
	const resetA2A = useA2AStore((state) => state.reset);
	const holds = useHoldsStore((state) => state.holds);
	const holdsThreadId = useHoldsStore((state) => state.threadId);
	const holdsError = useHoldsStore((state) => state.error);
	const loadHolds = useHoldsStore((state) => state.load);
	const refreshHolds = useHoldsStore((state) => state.refresh);
	const cancelHold = useHoldsStore((state) => state.cancel);
	const resetHolds = useHoldsStore((state) => state.reset);
	const agents = useAgentStore((state) => state.agents);
	const liveExecutions = useExecutionStore((state) => state.turns);
	const resolvedThread = detail?.id === threadId ? detail : listThread;
	const markRead = useThreadStore((state) => state.markRead);
	const refreshThreads = useThreadStore((state) => state.refresh);
	const branchThread = useThreadStore((state) => state.branch);
	const chatMatches = chatThreadId === threadId;
	const a2aMatches = a2aThreadId === threadId;
	const holdsMatch = holdsThreadId === threadId;
	const activeHolds = holdsMatch ? holds : EMPTY_HOLDS;
	const waitingHoldIds = new Set(
		messages.flatMap((message) => {
			const hold = message.extra?.hold as { holdId?: string; kind?: string } | undefined;
			return hold?.kind === "waiting" && hold.holdId ? [hold.holdId] : [];
		}),
	);
	const orphanHolds = activeHolds.filter((hold) => !waitingHoldIds.has(hold.holdId));
	const deleted = resolvedThread?.deletedAt !== null && resolvedThread?.deletedAt !== undefined;
	const latestMessageId = chatMatches && messages.length > 0 ? messages[messages.length - 1]?.id : undefined;
	const [visible, setVisible] = useState(
		() => typeof document === "undefined" || document.visibilityState !== "hidden",
	);
	const openedThreadRef = useRef<string | null>(null);
	const lastMarkedRef = useRef<{ threadId: string; messageId: string } | null>(null);
	const focusTargetRef = useRef<{ messageId: string | null; attempts: number }>({ messageId: null, attempts: 0 });
	const workspaceOpen = useWorkspaceStore((state) => state.threadId === threadId && state.open);
	const closeWorkspace = useWorkspaceStore((state) => state.close);
	const openTrajectory = useWorkspaceStore((state) => state.openTrajectory);
	const [actionError, setActionError] = useState<string | undefined>();
	const [taskFromMessage, setTaskFromMessage] = useState<MessageView | null>(null);
	const [cancelingHoldId, setCancelingHoldId] = useState<string | null>(null);

	useEffect(() => {
		if (!focusMessageId || !chatMatches || chatStatus !== "ready") return;
		if (focusTargetRef.current.messageId !== focusMessageId) {
			focusTargetRef.current = { messageId: focusMessageId, attempts: 0 };
		}
		const target = document.querySelector(`[data-message-id="${focusMessageId.replaceAll('"', '\\"')}"]`);
		if (target && typeof target.scrollIntoView === "function") {
			window.requestAnimationFrame(() => target.scrollIntoView({ behavior: "smooth", block: "center" }));
			const next = new URLSearchParams(searchParams);
			next.delete("message");
			setSearchParams(next, { replace: true });
			return;
		}
		if (hasMore && focusTargetRef.current.attempts < 5) {
			focusTargetRef.current.attempts += 1;
			void loadOlder();
		}
	}, [
		chatMatches,
		chatStatus,
		focusMessageId,
		hasMore,
		loadOlder,
		messages.length,
		searchParams,
		setSearchParams,
	]);

	useEffect(() => {
		if (!threadId || (paneParam !== "tasks" && paneParam !== "sessions")) return;
		useWorkspaceStore.getState().openFor(threadId, paneParam);
		const next = new URLSearchParams(searchParams);
		next.delete("pane");
		setSearchParams(next, { replace: true });
	}, [paneParam, searchParams, setSearchParams, threadId]);

	useEffect(() => {
		if (!threadId) return;
		return onWorkspaceOpen((request) => {
			let path = request.path.replace(/\\/g, "/");
			const projectPath = resolvedThread?.projectPath?.replace(/\\/g, "/").replace(/\/+$/, "");
			if (path.startsWith("/")) {
				if (!projectPath || !path.startsWith(`${projectPath}/`)) return;
				path = path.slice(projectPath.length + 1);
			}
			useWorkspaceStore.getState().openFor(threadId, "files");
			useWorkspaceStore.getState().requestOpen(path, request.line);
		});
	}, [resolvedThread?.projectPath, threadId]);
	const agentLabel = useCallback(
		(agentId: string) => agents.find((agent) => agent.id === agentId)?.displayName ?? agentId,
		[agents],
	);
	const threadLabel = useCallback(
		(sourceThreadId: string) =>
			threadList.find((item) => item.id === sourceThreadId)?.title ?? sourceThreadId,
		[threadList],
	);
	const handleOpenThread = useCallback(
		(sourceThreadId: string) => navigate(`/thread/${encodeURIComponent(sourceThreadId)}`),
		[navigate],
	);
	const handleRetryInvocation = useCallback(
		(invocationId: string) => retryInvocation(invocationId),
		[retryInvocation],
	);
	const handleTrajectoryMessage = useCallback(
		(message: MessageView) => {
			if (!threadId) return;
			openTrajectory(threadId, { messageId: message.id });
		},
		[openTrajectory, threadId],
	);
	const actionSenderLabel = useCallback(
		(message: MessageView) =>
			message.from.kind === "user"
				? "operator"
				: message.from.kind === "agent"
					? agentLabel(message.from.agentId)
					: message.from.service,
		[agentLabel],
	);
	const handleReplyMessage = useCallback(
		(message: MessageView) => {
			setActionError(undefined);
			setReplyTo({
				messageId: message.id,
				content: message.content,
				senderLabel: actionSenderLabel(message),
			});
			requestAnimationFrame(() => {
				document.querySelector<HTMLTextAreaElement>(".st-composer textarea")?.focus();
			});
		},
		[actionSenderLabel, setReplyTo],
	);
	const handleBranchMessage = useCallback(
		async (message: MessageView) => {
			if (!threadId) return;
			setActionError(undefined);
			try {
				const branched = await branchThread(threadId, {
					messageId: message.id,
					idempotencyKey: crypto.randomUUID(),
				});
				await refreshThreads();
				navigate(`/thread/${encodeURIComponent(branched.id)}`);
			} catch (error) {
				setActionError(error instanceof Error ? `分支失败：${error.message}` : "分支失败");
			}
		},
		[branchThread, navigate, refreshThreads, threadId],
	);
	const handleDeleteMessage = useCallback(
		async (message: MessageView) => {
			await deleteMessage(message.id);
		},
		[deleteMessage],
	);
	const handleLoadMessageDetail = useCallback(
		(messageId: string) => {
			void loadMessageDetail(messageId);
		},
		[loadMessageDetail],
	);
	const handleCreateTaskFromMessage = useCallback((message: MessageView) => {
		setTaskFromMessage(message);
	}, []);
	const handleRichBlockRespond = useCallback(
		async (messageId: string, blockId: string, input: RichBlockResponseInput) => {
			await respondToRichBlock(messageId, blockId, input.selectedIds, input.customInput);
			await refreshA2A();
		},
		[respondToRichBlock, refreshA2A],
	);

	const handleRichBlockGroupRespond = useCallback(
		async (messageId: string, groupId: string, answers: RichBlockGroupAnswerInput[]) => {
			await respondToRichBlockGroup(messageId, groupId, answers);
			await refreshA2A();
		},
		[respondToRichBlockGroup, refreshA2A],
	);

	const handleEventRefresh = useCallback(
		(topics: readonly ChangeTopic[]) => {
			if (topics.includes("messages")) {
				void refresh();
				void refreshHolds();
				if (threadId) void loadThreadApprovals(threadId);
			}
			if (topics.includes("tasks") && threadId) void useTasksStore.getState().refresh();
			if (topics.includes("queue") || topics.includes("live")) void refreshA2A();
			if (topics.includes("thread") && threadId) {
				void loadDetail(threadId);
				void refreshThreads();
				void loadThreadApprovals(threadId);
			}
		},
		[refresh, refreshHolds, refreshA2A, loadDetail, refreshThreads, loadThreadApprovals, threadId],
	);
	useLayoutEffect(() => {
		if (!threadId) return;
		useExecutionStore.getState().begin(threadId);
		return () => {
			useExecutionStore.getState().reset();
		};
	}, [threadId]);
	useThreadEvents({
		threadId: resolvedThread?.id,
		onRefresh: handleEventRefresh,
		onStream: (event) => useExecutionStore.getState().apply(event.threadId, event.event),
		onNavigate: (event) => {
			const workspace = useWorkspaceStore.getState();
			workspace.openFor(event.threadId, "files");
			if (event.action === "open") workspace.requestOpen(event.path, event.line);
			else workspace.requestReveal(event.path);
			void workspaceApi.ackNavigate(event.threadId, event.requestId, "applied").catch(() => undefined);
		},
		onPreview: (event) => {
			useWorkspaceStore.getState().openPreview(event.threadId, {
				url: event.url,
				host: event.host,
				port: event.port,
				path: event.path,
				requestId: event.requestId,
			});
			void previewApi.ack(event.threadId, event.requestId, "applied").catch(() => undefined);
		},
	});
	const realtimeStatus = useEventStore((state) => (state.threadId === threadId ? state.status : "idle"));
	const realtimeLive = realtimeStatus === "live";

	useEffect(() => {
		if (!threadId) return;
		void loadDetail(threadId);
		void loadLatest(threadId);
		void loadA2A(threadId);
		void loadHolds(threadId);
		void loadThreadApprovals(threadId);
		void useTasksStore.getState().load(threadId);
		return () => {
			reset();
			resetA2A();
			resetHolds();
			useTasksStore.getState().reset();
			const workspace = useWorkspaceStore.getState();
			if (workspace.threadId === threadId) workspace.close();
		};
	}, [threadId, loadDetail, loadLatest, loadA2A, loadHolds, loadThreadApprovals, reset, resetA2A, resetHolds]);

	const approvalsMap = useMemo(
		() => new Map(threadApprovals.map((approval) => [approval.approvalId, approval])),
		[threadApprovals],
	);
	const handleDecideApproval = useCallback(
		async (
			approvalId: string,
			decision: "accepted" | "rejected",
			reason?: string,
			overrides?: ThreadProposalOverrides,
		) => {
			await decideApproval(approvalId, decision, reason, overrides);
			if (threadId) await loadThreadApprovals(threadId);
			await refresh();
		},
		[decideApproval, loadThreadApprovals, refresh, threadId],
	);
	const handleRequestRevisionApproval = useCallback(
		async (approvalId: string, instruction: string) => {
			await requestRevisionApproval(approvalId, { instruction });
			if (threadId) await loadThreadApprovals(threadId);
			await refresh();
		},
		[loadThreadApprovals, refresh, requestRevisionApproval, threadId],
	);
	const openNeedsMe = useCallback(() => navigate("/needs-me"), [navigate]);

	useEffect(() => {
		if (!threadId || !a2aMatches || a2aDrafts.length === 0) return;
		useExecutionStore.getState().hydrate(threadId, a2aDrafts);
	}, [threadId, a2aMatches, a2aDrafts]);

	useEffect(() => {
		const onChange = (): void => setVisible(document.visibilityState !== "hidden");
		document.addEventListener("visibilitychange", onChange);
		return () => document.removeEventListener("visibilitychange", onChange);
	}, []);

	useEffect(() => {
		if (!threadId || !chatMatches || chatStatus !== "ready" || deleted) return;
		if (openedThreadRef.current === threadId) return;
		openedThreadRef.current = threadId;
		if (!latestMessageId) return;
		lastMarkedRef.current = { threadId, messageId: latestMessageId };
		void markRead(threadId, latestMessageId).then((ok) => {
			if (!ok) lastMarkedRef.current = null;
		});
	}, [threadId, chatMatches, chatStatus, deleted, latestMessageId, markRead]);

	useEffect(() => {
		if (!threadId || !chatMatches || chatStatus !== "ready" || deleted || !latestMessageId) return;
		if (openedThreadRef.current !== threadId) return;
		const last = lastMarkedRef.current;
		if (last?.threadId === threadId && last.messageId === latestMessageId) return;
		if (!followingLatest || !visible) return;
		lastMarkedRef.current = { threadId, messageId: latestMessageId };
		void markRead(threadId, latestMessageId).then((ok) => {
			if (!ok) lastMarkedRef.current = null;
		});
	}, [threadId, chatMatches, chatStatus, deleted, latestMessageId, followingLatest, visible, markRead]);

	const poll = useCallback(async () => {
		if (!threadId || detailStatus === "not_found") return true;
		if (useChatStore.getState().threadId !== threadId) return true;
		return refresh();
	}, [threadId, detailStatus, refresh]);
	usePolling(poll, { intervalMs: realtimeLive ? 30_000 : 2_000, runImmediately: false });
	const pollA2A = useCallback(async () => {
		if (!threadId || detailStatus === "not_found") return true;
		if (detail?.deletedAt !== null && detail?.deletedAt !== undefined) return true;
		if (useA2AStore.getState().threadId !== threadId) return true;
		return refreshA2A();
	}, [threadId, detailStatus, detail?.deletedAt, refreshA2A]);
	usePolling(pollA2A, { intervalMs: realtimeLive ? 5_000 : 2_000, runImmediately: false });
	const pollHolds = useCallback(async () => {
		if (!threadId || detailStatus === "not_found") return true;
		if (detail?.deletedAt !== null && detail?.deletedAt !== undefined) return true;
		if (useHoldsStore.getState().threadId !== threadId) return true;
		return refreshHolds();
	}, [threadId, detailStatus, detail?.deletedAt, refreshHolds]);
	usePolling(pollHolds, { intervalMs: realtimeLive ? 5_000 : 2_000, runImmediately: false });

	const handleCancelHold = useCallback(
		async (holdId: string) => {
			setActionError(undefined);
			setCancelingHoldId(holdId);
			try {
				await cancelHold(holdId);
			} catch (error) {
				setActionError(error instanceof Error ? error.message : "取消等待失败");
			} finally {
				setCancelingHoldId(null);
			}
		},
		[cancelHold],
	);
	const handleCancelHoldAction = useCallback(
		(holdId: string) => {
			void handleCancelHold(holdId);
		},
		[handleCancelHold],
	);

	if (!threadId) {
		return (
			<section className="st-empty-panel">
				<h1>对话不存在</h1>
				<Link className="st-button st-button-secondary" to="/">
					返回
				</Link>
			</section>
		);
	}

	const thread = resolvedThread;
	if (!thread && detailStatus === "not_found") {
		return (
			<section className="st-empty-panel">
				<h1>对话不存在</h1>
				<p>它可能已被删除，或者不在当前 operator 名下。</p>
				<Link className="st-button st-button-secondary" to="/">
					返回
				</Link>
			</section>
		);
	}
	if (!thread && detailStatus === "error") {
		return (
			<section className="st-empty-panel">
				<h1>对话加载失败</h1>
				<p>{detailError ?? "daemon 暂时没有响应。"}</p>
				<button type="button" className="st-button" onClick={() => void loadDetail(threadId)}>
					重试
				</button>
				<Link className="st-button st-button-secondary" to="/">
					返回
				</Link>
			</section>
		);
	}
	if (!thread) {
		return <p className="st-page-note">{detailStatus === "loading" || listStatus === "loading" ? "正在加载对话…" : "对话不存在"}</p>;
	}

	return (
		<>
			<section
				className={`st-thread-page-body${workspaceOpen ? " has-workspace" : ""}`}
				aria-busy={!chatMatches || chatStatus === "loading"}
			>
			<div className="st-thread-main-column">
			{deleted ? <p className="st-thread-deleted">这个对话已删除，历史只读。</p> : null}
			{actionError ? (
				<p className="st-error st-action-error" role="alert">
					{actionError}
					<button type="button" className="st-link-button" onClick={() => setActionError(undefined)}>
						关闭
					</button>
				</p>
			) : null}
			{realtimeStatus === "fallback" ? (
				<p className="st-realtime-note" role="status">
					实时更新不可用，正在使用轮询。
				</p>
			) : null}
			{holdsMatch && (orphanHolds.length > 0 || holdsError) ? (
				<HoldCard
					holds={orphanHolds}
					error={holdsError}
					cancelingId={cancelingHoldId}
					onCancel={deleted ? undefined : handleCancelHoldAction}
				/>
			) : null}
			<MessageList
				thread={thread}
				messages={chatMatches ? messages : []}
				status={chatMatches ? chatStatus : "loading"}
				error={chatMatches ? chatError : undefined}
				hasMore={chatMatches ? hasMore : false}
				loadingOlder={chatMatches ? loadingOlder : false}
				followingLatest={chatMatches ? followingLatest : true}
				focusMessageId={focusMessageId}
				offlineSnapshot={chatMatches ? offlineSnapshot : false}
				pendingUserMessages={chatMatches ? pendingUserMessages : []}
				onLoadOlder={() => void loadOlder()}
				onLoadMessageDetail={chatMatches ? handleLoadMessageDetail : undefined}
				onRetry={() => void refresh()}
				onRetryInvocation={handleRetryInvocation}
				onResumeLatest={() => void resumeLatest()}
				liveInvocations={a2aMatches ? a2aLive : undefined}
				liveExecutions={liveExecutions}
				agentLabel={agentLabel}
				threadLabel={threadLabel}
				onOpenThread={handleOpenThread}
				onRichBlockRespond={deleted ? undefined : handleRichBlockRespond}
				onRichBlockGroupRespond={deleted ? undefined : handleRichBlockGroupRespond}
				onReplyMessage={deleted ? undefined : handleReplyMessage}
				onBranchMessage={deleted ? undefined : (message) => void handleBranchMessage(message)}
				onDeleteMessage={deleted ? undefined : handleDeleteMessage}
				onTrajectoryMessage={deleted ? undefined : handleTrajectoryMessage}
				onCreateTask={deleted ? undefined : handleCreateTaskFromMessage}
				holds={activeHolds}
				cancelingHoldId={cancelingHoldId}
				onCancelHold={deleted ? undefined : handleCancelHoldAction}
				approvals={approvalsMap}
				onDecideApproval={deleted ? undefined : handleDecideApproval}
				onRequestRevisionApproval={deleted ? undefined : handleRequestRevisionApproval}
				onOpenNeedsMe={openNeedsMe}
			/>
			{a2aMatches && (a2aStatus === "error" || a2aError !== undefined) ? (
				<p className="st-a2a-degraded" role="status">
					队列状态暂时不可用{a2aError ? `：${a2aError}` : "。"}
					<button type="button" className="st-link-button" onClick={() => void refreshA2A()}>
						重试
					</button>
				</p>
			) : null}
			<ExecutionRow
				live={a2aMatches ? a2aLive : []}
				queue={a2aMatches ? a2aQueue : []}
				agents={agents}
				onStopAgent={a2aMatches && !deleted ? cancelAgent : undefined}
				onSteer={a2aMatches && !deleted ? steerQueue : undefined}
				onRemoveEntry={a2aMatches && !deleted ? removeQueueEntry : undefined}
				onClearQueue={a2aMatches && !deleted ? clearQueue : undefined}
				cap={a2aCap}
			/>
			<div className="st-composer-wrap">
				<Composer
					key={threadId}
					threadId={threadId}
					agents={agents}
					liveAgentIds={a2aMatches && !deleted ? [...new Set(a2aLive.map((item) => item.agentId))] : []}
					onStopAll={async () => {
						const errors: string[] = [];
						for (const agentId of new Set(a2aLive.map((item) => item.agentId))) {
							try {
								await cancelAgent(agentId);
							} catch (error) {
								errors.push(error instanceof Error ? error.message : "停止失败");
							}
						}
						if (errors.length > 0) throw new Error(errors[0]);
					}}
					onSend={async (content, idempotencyKey, targetAgentIds, attachments, replyTargetId) => {
						if (replyTargetId !== undefined) {
							if (targetAgentIds && attachments)
								await send(content, idempotencyKey, targetAgentIds, attachments, replyTargetId);
							else if (targetAgentIds)
								await send(content, idempotencyKey, targetAgentIds, undefined, replyTargetId);
							else if (attachments)
								await send(content, idempotencyKey, undefined, attachments, replyTargetId);
							else await send(content, idempotencyKey, undefined, undefined, replyTargetId);
						} else if (targetAgentIds && attachments) await send(content, idempotencyKey, targetAgentIds, attachments);
						else if (targetAgentIds) await send(content, idempotencyKey, targetAgentIds);
						else if (attachments) await send(content, idempotencyKey, undefined, attachments);
						else await send(content, idempotencyKey);
						await refreshA2A();
					}}
					replyTo={replyTo}
					onClearReply={() => setReplyTo(null)}
					disabled={deleted}
					disabledReason="这个对话已删除，不能再发送消息。"
				/>
			</div>
			</div>
			{workspaceOpen ? (
				<RightRail
					threadId={threadId}
					rootLabel={thread.projectPath.split(/[\\/]/).filter(Boolean).pop() ?? thread.projectPath}
					agents={agents}
					agentLabel={agentLabel}
					workspaceApi={workspaceApi}
					trajectoryApi={trajectoryApi}
					workflowSopApi={workflowSopApi}
					onClose={closeWorkspace}
				/>
			) : null}
			{taskFromMessage && threadId && taskFromMessage.threadId === threadId ? (
				<CreateTaskFromMessageDialog
					message={taskFromMessage}
					agents={agents}
					onClose={() => setTaskFromMessage(null)}
					onCreated={() => useWorkspaceStore.getState().openFor(threadId, "tasks")}
				/>
			) : null}
			</section>
		</>
	);
}
