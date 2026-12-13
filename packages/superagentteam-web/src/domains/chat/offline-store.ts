import type { MessageView } from "./api";

const DB_NAME = "superagentteam-offline";
const DB_VERSION = 1;
const STORE = "thread-messages";
const MAX_SNAPSHOT_MESSAGES = 50;
const MAX_SNAPSHOT_THREADS = 10;

export interface OfflineMessagesSnapshot {
	messages: MessageView[];
	hasMore: boolean;
	followingLatest: boolean;
	updatedAt: number;
}

export interface ChatOfflineStore {
	saveMessages(threadId: string, messages: MessageView[], hasMore: boolean, followingLatest: boolean): Promise<void>;
	loadMessages(threadId: string): Promise<OfflineMessagesSnapshot | null>;
	clear(): Promise<void>;
}

interface ThreadMessagesRecord {
	threadId: string;
	messages: MessageView[];
	hasMore: boolean;
	followingLatest: boolean;
	updatedAt: number;
}

let dbPromise: Promise<IDBDatabase | null> | null = null;

function openDB(): Promise<IDBDatabase | null> {
	if (typeof indexedDB === "undefined") return Promise.resolve(null);
	if (!dbPromise) {
		dbPromise = new Promise((resolve) => {
			const request = indexedDB.open(DB_NAME, DB_VERSION);
			request.onupgradeneeded = () => {
				const db = request.result;
				if (!db.objectStoreNames.contains(STORE)) {
					db.createObjectStore(STORE, { keyPath: "threadId" });
				}
			};
			request.onsuccess = () => resolve(request.result);
			request.onerror = () => resolve(null);
			request.onblocked = () => resolve(null);
		});
	}
	return dbPromise;
}

function isPersistable(message: MessageView): boolean {
	return !(message.lifecycle?.kind === "response" && message.lifecycle.status === "processing");
}

function cleanMessages(messages: readonly MessageView[]): MessageView[] {
	return messages.filter(isPersistable).slice(-MAX_SNAPSHOT_MESSAGES);
}

async function pruneThreads(db: IDBDatabase): Promise<void> {
	const transaction = db.transaction(STORE, "readwrite");
	const store = transaction.objectStore(STORE);
	await new Promise<void>((resolve, reject) => {
		const request = store.getAll();
		request.onsuccess = () => {
			const records = request.result as ThreadMessagesRecord[];
			if (records.length > MAX_SNAPSHOT_THREADS) {
				const stale = records
					.sort((left, right) => left.updatedAt - right.updatedAt)
					.slice(0, records.length - MAX_SNAPSHOT_THREADS);
				for (const record of stale) store.delete(record.threadId);
			}
		};
		request.onerror = () => reject(request.error);
		transaction.oncomplete = () => resolve();
		transaction.onerror = () => reject(transaction.error);
		transaction.onabort = () => reject(transaction.error);
	});
}

export const chatOfflineStore: ChatOfflineStore = {
	async saveMessages(threadId, messages, hasMore, followingLatest) {
		const db = await openDB();
		if (!db) return;
		const clean = cleanMessages(messages);
		const record: ThreadMessagesRecord = {
			threadId,
			messages: clean,
			hasMore,
			followingLatest,
			updatedAt: Date.now(),
		};
		await new Promise<void>((resolve, reject) => {
			const transaction = db.transaction(STORE, "readwrite");
			transaction.objectStore(STORE).put(record);
			transaction.oncomplete = () => resolve();
			transaction.onerror = () => reject(transaction.error);
			transaction.onabort = () => reject(transaction.error);
		});
		await pruneThreads(db);
	},

	async loadMessages(threadId) {
		const db = await openDB();
		if (!db) return null;
		const record = await new Promise<ThreadMessagesRecord | undefined>((resolve, reject) => {
			const transaction = db.transaction(STORE, "readonly");
			const request = transaction.objectStore(STORE).get(threadId);
			request.onsuccess = () => resolve(request.result as ThreadMessagesRecord | undefined);
			request.onerror = () => reject(request.error);
		});
		if (!record) return null;
		const messages = cleanMessages(record.messages);
		return {
			messages,
			hasMore: record.hasMore,
			followingLatest: record.followingLatest ?? true,
			updatedAt: record.updatedAt,
		};
	},

	async clear() {
		const db = await openDB();
		if (!db) return;
		await new Promise<void>((resolve, reject) => {
			const transaction = db.transaction(STORE, "readwrite");
			transaction.objectStore(STORE).clear();
			transaction.oncomplete = () => resolve();
			transaction.onerror = () => reject(transaction.error);
			transaction.onabort = () => reject(transaction.error);
		});
	},
};
