import { memoryKindGroup, memorySourceLabel } from "@/domains/memory/labels";
import type { MemoryListItem } from "@/domains/memory/store";
import { formatRelative } from "@/lib/time";

export interface MemoryResultListProps {
	items: readonly MemoryListItem[];
	selectedAnchor: string | null;
	onSelect(anchor: string): void;
}

export function MemoryResultList({ items, selectedAnchor, onSelect }: MemoryResultListProps) {
	return (
		<ul className="st-memory-results" data-testid="memory-results">
			{items.map((item) => {
				const selected = item.anchor === selectedAnchor;
				return (
					<li key={item.anchor} className={`st-memory-result${selected ? " is-selected" : ""}`}>
						<button
							type="button"
							className="st-memory-result-btn"
							onClick={() => onSelect(item.anchor)}
							aria-current={selected ? "true" : undefined}
							data-testid={`memory-result-${item.anchor}`}
						>
							<span className="st-memory-result-top">
								<span className={`st-memory-kind is-${memoryKindGroup(item.kind)}`}>{item.kind}</span>
								<span className="st-memory-result-title">{item.title}</span>
								{item.stale ? <span className="st-memory-stale">stale</span> : null}
							</span>
							{item.snippet ? <span className="st-memory-snippet">{item.snippet}</span> : null}
							<span className="st-memory-result-meta">
								<span className="st-memory-source">
									{memorySourceLabel(item.sourceRef, item.threadId, item.threadTitle)}
								</span>
								<span aria-hidden="true">·</span>
								<span>{formatRelative(item.updatedAt)}</span>
								{item.match ? (
									<>
										<span aria-hidden="true">·</span>
										<span className={`st-memory-match is-${item.match}`}>
											{item.match === "fts" ? "FTS" : "LEXICAL"}
										</span>
									</>
								) : null}
								{item.score !== undefined ? <span>{item.score.toFixed(2)}</span> : null}
							</span>
						</button>
					</li>
				);
			})}
		</ul>
	);
}
