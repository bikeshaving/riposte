import {randomUUID} from "node:crypto";

import type {Attachment} from "./attachments.ts";
import {readOutbox, saveOutbox} from "./config.ts";
import type {Draft, Outgoing} from "./outgoing.ts";

export interface Waiting {
	id: string;
	outgoing: Outgoing;
	draft: Draft;
	sendAt: number;
}

export interface OutboxOptions {
	path?: string | null;
	send(entry: Waiting): Promise<void>;
}

function encode(entry: Waiting): string {
	return JSON.stringify({
		...entry,
		draft: {
			...entry.draft,
			attachments: (entry.draft.attachments ?? []).map((file) => ({
				...file,
				content: Buffer.from(file.content).toString("base64"),
			})),
		},
		outgoing: {
			...entry.outgoing,
			raw: Buffer.from(entry.outgoing.raw).toString("base64"),
			copy:
				entry.outgoing.copy &&
				Buffer.from(entry.outgoing.copy).toString("base64"),
		},
	});
}

function decode(value: string): Waiting {
	const entry = JSON.parse(value) as
		Omit<Waiting, "draft" | "outgoing"> &
		{
			outgoing: Omit<Outgoing, "raw" | "copy"> & {raw: string; copy?: string};
			draft: Omit<Draft, "savedAt" | "attachments"> &
				{
					savedAt?: string;
					attachments?: Array<Omit<Attachment, "content"> & {content: string}>;
				};
		};
	return {
		...entry,
		draft: {
			...entry.draft,
			attachments: (entry.draft.attachments ?? []).map((file) => ({
				...file,
				content: new Uint8Array(Buffer.from(file.content, "base64")),
			})),
			savedAt: entry.draft.savedAt ? new Date(entry.draft.savedAt) : undefined,
		},
		outgoing: {
			...entry.outgoing,
			raw: new Uint8Array(Buffer.from(entry.outgoing.raw, "base64")),
			copy: entry.outgoing.copy
				? new Uint8Array(Buffer.from(entry.outgoing.copy, "base64"))
				: undefined,
		},
	};
}

export interface Outbox {
	readonly waiting: Waiting[];
	readonly pending: number;
	add(outgoing: Outgoing, draft: Draft, delay: number): Waiting;
	cancel(id: string): Waiting | null;

	/**
	 * The emails left on disk by an earlier run: ones that were waiting when
	 * it stopped, or that failed to send. They aren't sent; they stay on disk
	 * until `release` says they're dealt with.
	 */
	restore(): Promise<Waiting[]>;
	release(id: string): void;
	sendNow(): void;
	flush(): Promise<void>;
	dispose(): void;
}

export function createOutbox({path, send}: OutboxOptions): Outbox {
	const waiting: Waiting[] = [];
	const timers = new Map<string, ReturnType<typeof setTimeout>>();
	const sending = new Map<string, {entry: Waiting; done: Promise<void>}>();
	const kept: Waiting[] = [];
	let writing = Promise.resolve();

	const save = () => {
		if (!path) {
			return;
		}

		const entries = [
			...waiting,
			...[...sending.values()].map(({entry}) => entry),
			...kept,
		].map((entry) => ({id: entry.id, value: encode(entry)}));
		writing = writing
			.then(() => saveOutbox(path, entries))
			.catch(() => undefined);
	};

	const take = (id: string) => {
		const index = waiting.findIndex((entry) => entry.id === id);
		if (index < 0) {
			return null;
		}

		clearTimeout(timers.get(id));
		timers.delete(id);
		return waiting.splice(index, 1)[0];
	};

	const fire = (id: string) => {
		const entry = take(id);
		if (!entry) {
			return;
		}

		const done = send(entry)
			.catch(() => {
				kept.push(entry);
			})
			.finally(() => {
				sending.delete(id);
				save();
			});
		sending.set(id, {entry, done});
	};

	const sendNow = () => {
		for (const {id} of [...waiting]) {
			fire(id);
		}
	};

	return {
		waiting,
		get pending() {
			return waiting.length + sending.size;
		},
		add(outgoing, draft, delay) {
			const wait = Math.max(0, delay) * 1000;
			const entry = {
				id: randomUUID(),
				outgoing,
				draft,
				sendAt: Date.now() + wait,
			};
			waiting.push(entry);
			save();
			timers.set(entry.id, setTimeout(() => fire(entry.id), wait));
			return entry;
		},
		cancel(id) {
			const entry = take(id);
			if (entry) {
				save();
			}

			return entry;
		},
		async restore() {
			if (!path) {
				return [];
			}

			const known = new Set([
				...waiting.map(({id}) => id),
				...sending.keys(),
				...kept.map(({id}) => id),
			]);
			const found = (await readOutbox(path)).map(decode)
				.filter((entry) => !known.has(entry.id));
			kept.push(...found);
			return found;
		},
		release(id) {
			const index = kept.findIndex((entry) => entry.id === id);
			if (index >= 0) {
				kept.splice(index, 1);
				save();
			}
		},
		sendNow,
		async flush() {
			sendNow();
			await Promise.all([...sending.values()].map(({done}) => done));
			await writing;
		},
		dispose() {
			for (const timer of timers.values()) {
				clearTimeout(timer);
			}

			timers.clear();
		},
	};
}
