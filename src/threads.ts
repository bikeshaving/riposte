import type {Summary} from "./store.ts";

export interface Thread {
	messages: Summary[];
	here: Summary[];
	latest: Summary;
	unread: boolean;
}

export function messageKey(id = ""): string {
	return id.trim().replace(/^<|>$/g, "").toLowerCase();
}

export function buildThreads(here: Summary[], related: Summary[]): Thread[] {
	const parent = new Map<string, string>();
	const root = (node: string): string => {
		let at = node;
		while (parent.has(at) && parent.get(at) !== at) {
			at = parent.get(at)!;
		}

		parent.set(node, at);
		return at;
	};
	const join = (a: string, b: string) => {
		const ra = root(a);
		const rb = root(b);
		if (ra !== rb) {
			parent.set(rb, ra);
		}
	};

	const seen = new Set<string>();
	const all: Array<{summary: Summary; node: string; here: boolean}> = [];
	for (const [list, isHere] of [[here, true], [related, false]] as const) {
		for (const summary of list) {
			const key = messageKey(summary.messageId);
			if (key && seen.has(key)) {
				continue;
			}

			if (key) {
				seen.add(key);
			}

			const node = key ? `id:${key}` : `row:${all.length}`;
			root(node);
			for (const linked of [summary.inReplyTo, ...summary.references ?? []]) {
				const other = messageKey(linked);
				if (other) {
					join(node, `id:${other}`);
				}
			}

			if (summary.threadId) {
				join(node, `thread:${summary.threadId}`);
			}

			all.push({summary, node, here: isHere});
		}
	}

	const groups = new Map<string, typeof all>();
	for (const entry of all) {
		const key = root(entry.node);
		const group = groups.get(key);
		if (group) {
			group.push(entry);
		} else {
			groups.set(key, [entry]);
		}
	}

	const time = (summary: Summary) => summary.date?.getTime() ?? 0;
	const threads: Thread[] = [];
	for (const group of groups.values()) {
		const inFolder = group.filter((entry) => entry.here)
			.map((entry) => entry.summary)
			.sort((a, b) => time(b) - time(a));
		if (!inFolder.length) {
			continue;
		}

		const messages = group.map((entry) => entry.summary)
			.sort((a, b) => time(a) - time(b));
		threads.push({
			messages,
			here: inFolder,
			latest: messages[messages.length - 1],
			unread: inFolder.some((summary) => !summary.seen),
		});
	}

	return threads.sort((a, b) =>
		time(b.latest) - time(a.latest) || time(b.here[0]) - time(a.here[0]));
}
