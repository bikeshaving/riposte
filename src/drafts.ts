import type {Draft} from "./outgoing.ts";
import type {Summary} from "./store.ts";
import {messageKey} from "./threads.ts";

export interface DraftEntry {
	key: string;
	draft: Draft | null;
	summary: Summary | null;
	pending: boolean;
}

export interface DraftBook {
	readonly entries: DraftEntry[];
	sync(summaries: Summary[]): void;
	keep(draft: Draft): DraftEntry;
	settle(draft: Draft): void;
	revert(draft: Draft): void;
	forget(messageId: string): DraftEntry | null;
	find(messageId: string): DraftEntry | null;
	forConversation(messageIds: string[]): DraftEntry | null;
	answers(messageId: string): boolean;
	load(
		entry: DraftEntry,
		read: (summary: Summary) => Promise<Draft>,
	): Promise<Draft>;
}

function repliesTo(entry: DraftEntry): string[] {
	const {draft, summary} = entry;
	const inReplyTo = draft
		? draft.inReplyTo
		: summary ? summary.inReplyTo ?? "" : "";
	const references = draft
		? draft.references.split(/\s+/)
		: summary ? summary.references ?? [] : [];
	return [inReplyTo, ...references].map((id) => messageKey(id)).filter(Boolean);
}

function savedTime(entry: DraftEntry): number {
	const {draft, summary} = entry;
	const date = draft && draft.savedAt
		? draft.savedAt
		: summary ? summary.date : null;
	return date ? date.getTime() : Date.now();
}

export function createDraftBook(): DraftBook {
	let entries: DraftEntry[] = [];
	const loading = new Map<DraftEntry, Promise<Draft>>();

	const find = (messageId: string) => {
		const key = messageKey(messageId);
		return key ? entries.find((entry) => entry.key === key) ?? null : null;
	};

	return {
		get entries() {
			return entries;
		},
		sync(summaries) {
			const newest = new Map<string, Summary>();
			for (const summary of summaries) {
				const key = messageKey(summary.messageId) || summary.id;
				const seen = newest.get(key);
				if (
					!seen || (summary.date?.getTime() ?? 0) > (seen.date?.getTime() ?? 0)
				) {
					newest.set(key, summary);
				}
			}

			const next: DraftEntry[] = [];
			for (const [key, summary] of newest) {
				const entry = entries.find((each) => each.key === key);
				if (entry) {
					if (
						entry.summary && entry.summary.id !== summary.id && !entry.pending
					) {
						entry.draft = null;
						loading.delete(entry);
					}

					entry.summary = summary;
					next.push(entry);
				} else {
					next.push({key, draft: null, summary, pending: false});
				}
			}

			for (const entry of entries) {
				if (entry.pending && !newest.has(entry.key)) {
					next.push(entry);
				}
			}

			entries = next;
		},
		keep(draft) {
			const key = messageKey(draft.messageId);
			let entry = find(draft.messageId);
			if (entry) {
				entry.draft = draft;
				entry.pending = true;
			} else {
				entry = {key, draft, summary: null, pending: true};
				entries = [...entries, entry];
			}

			return entry;
		},
		settle(draft) {
			const entry = find(draft.messageId);
			if (entry && entry.draft === draft) {
				entry.pending = false;
			}
		},
		revert(draft) {
			const entry = find(draft.messageId);
			if (!entry || entry.draft !== draft) {
				return;
			}

			if (entry.summary) {
				entry.draft = null;
				entry.pending = false;
			} else {
				entries = entries.filter((each) => each !== entry);
			}
		},
		forget(messageId) {
			const entry = find(messageId);
			if (entry) {
				entries = entries.filter((each) => each !== entry);
				loading.delete(entry);
			}

			return entry;
		},
		find,
		forConversation(messageIds) {
			const keys = new Set(
				messageIds.map((id) => messageKey(id)).filter(Boolean),
			);
			return entries
				.filter((entry) => repliesTo(entry).some((key) => keys.has(key)))
				.sort((a, b) => savedTime(b) - savedTime(a))[0] ?? null;
		},
		answers(messageId) {
			const key = messageKey(messageId);
			return !!key && entries.some((entry) => repliesTo(entry)[0] === key);
		},
		load(entry, read) {
			if (entry.draft) {
				return Promise.resolve(entry.draft);
			}

			let pending = loading.get(entry);
			if (!pending) {
				pending = read(entry.summary!).then((draft) => {
					if (!entry.draft) {
						entry.draft = draft;
					}

					return entry.draft;
				});
				pending.catch(() => loading.delete(entry));
				loading.set(entry, pending);
			}

			return pending;
		},
	};
}
