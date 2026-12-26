import type { DatabaseSync } from "node:sqlite";
import {
	type ProjectIdentity,
	resolveProjectMemoryDbPath,
	tryResolveProjectIdentity,
} from "../domains/workspace/project-identity.ts";
import { resolveMemoryDatabasePath } from "./database.ts";

export interface ProjectMemoryScopeOptions {
	readonly dataDir?: string;
	readonly memoryDbPath?: string;
	readonly installationRoot?: string;
	/** CLI --project-path: never fall back to the home DB without an installationRoot match. */
	readonly requireProjectScope?: boolean;
}

export interface ProjectMemoryScope {
	readonly dbPath: string;
	readonly projectId: string | null;
	readonly isHomeProject: boolean;
	readonly projectPath: string | null;
}

function isUnscopedProjectPath(projectPath: string | null | undefined): boolean {
	return !projectPath || projectPath.trim() === "" || projectPath.trim() === "default";
}

/**
 * Resolve which memory database serves a project-bound context.
 *
 * - External / other projects get a physically isolated
 *   `<dataDir>/projects/<projectId>/memory.db`.
 * - The installation's own project (and unscoped legacy callers) keep the
 *   `<dataDir>/memory.db` home database, preserving existing F109 memory and the
 *   Hub memory page while external projects stay isolated.
 * - Without an installationRoot (unit tests / legacy callers), the home
 *   database is used to preserve pre-F123 behavior.
 */
export function resolveProjectMemoryScope(
	projectPath: string | null | undefined,
	options: ProjectMemoryScopeOptions,
): ProjectMemoryScope | null {
	if (options.memoryDbPath) {
		let projectId: string | null = null;
		if (!isUnscopedProjectPath(projectPath) && options.installationRoot) {
			const identity = tryResolveProjectIdentity(projectPath!);
			projectId = identity?.projectId ?? null;
		}
		return {
			dbPath: options.memoryDbPath,
			projectId,
			isHomeProject: projectId === null,
			projectPath: projectPath && !isUnscopedProjectPath(projectPath) ? projectPath : null,
		};
	}

	const homePath = () => resolveMemoryDatabasePath({ dataDir: options.dataDir });
	if (isUnscopedProjectPath(projectPath)) {
		return { dbPath: homePath(), projectId: null, isHomeProject: true, projectPath: null };
	}
	if (!options.installationRoot && !options.requireProjectScope) {
		return { dbPath: homePath(), projectId: null, isHomeProject: true, projectPath: null };
	}

	const project = tryResolveProjectIdentity(projectPath!);
	if (!project) return null;
	if (!options.dataDir || options.dataDir.trim() === "") {
		return null;
	}
	const homeProjectId = options.installationRoot
		? (tryResolveProjectIdentity(options.installationRoot)?.projectId ?? null)
		: null;
	const isHomeProject = project.projectId === homeProjectId;
	return {
		dbPath: isHomeProject ? homePath() : resolveProjectMemoryDbPath(options.dataDir, project.projectId),
		projectId: project.projectId,
		isHomeProject,
		projectPath: project.logicalRoot,
	};
}

export interface ProjectMemoryIndexTarget {
	readonly identity: ProjectIdentity;
	readonly dbPath: string;
	readonly root: string;
	readonly projectId: string;
	readonly isHomeProject: boolean;
}

export function resolveProjectMemoryIndexTarget(
	projectPath: string,
	options: ProjectMemoryScopeOptions,
): ProjectMemoryIndexTarget | null {
	const identity = tryResolveProjectIdentity(projectPath);
	if (!identity) return null;
	const scope = resolveProjectMemoryScope(projectPath, options);
	if (!scope) return null;
	// Home project indexes the running installation checkout, so a runtime worktree
	// never indexes a stale primary checkout. External projects index their primary
	// checkout (logicalRoot) so every linked worktree shares one workspace/anchors.
	const homeIdentity =
		scope.isHomeProject && options.installationRoot ? tryResolveProjectIdentity(options.installationRoot) : null;
	return {
		identity,
		dbPath: scope.dbPath,
		root: homeIdentity ? homeIdentity.root : identity.logicalRoot,
		projectId: identity.projectId,
		isHomeProject: scope.isHomeProject,
	};
}

export function listProjectThreadIds(controlDb: DatabaseSync, projectId: string): string[] {
	const rows = controlDb
		.prepare(
			`SELECT id, project_path FROM threads
			 WHERE deleted_at IS NULL AND project_path IS NOT NULL AND project_path <> '' AND project_path <> 'default'`,
		)
		.all() as unknown as Array<{ id: string; project_path: string }>;
	return rows
		.filter((row) => tryResolveProjectIdentity(row.project_path)?.projectId === projectId)
		.map((row) => row.id);
}
