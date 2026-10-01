export type Bindings = Record<string, string>;

export interface Command {
	name: string;
	count: number | null;
}

const NAMED_KEYS: Record<string, string> = {
	" ": "<Space>",
	ArrowDown: "<Down>",
	ArrowUp: "<Up>",
	ArrowLeft: "<Left>",
	ArrowRight: "<Right>",
	Enter: "<CR>",
	Escape: "<Esc>",
	Tab: "<Tab>",
	Backspace: "<BS>",
	PageDown: "<PageDown>",
	PageUp: "<PageUp>",
	Home: "<Home>",
	End: "<End>",
	"<": "<lt>",
};

export function keyName(
	event: {key: string; ctrlKey?: boolean; altKey?: boolean; metaKey?: boolean},
): string {
	let name = NAMED_KEYS[event.key] ?? event.key;
	if (name.length === 1 && event.ctrlKey) {
		name = `<C-${name.toLowerCase()}>`;
	} else if (name.length === 1 && (event.altKey || event.metaKey)) {
		name = `<M-${name}>`;
	} else if (name.startsWith("<") && name.length > 1 && event.ctrlKey) {
		name = `<C-${name.slice(1)}`;
	}

	return name;
}

export function isTyping(ev: Event): boolean {
	const target = ev.target as HTMLElement | null;
	return !!target && (
		target.isContentEditable ||
		["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName)
	);
}

function tokenize(sequence: string): string[] {
	return sequence.match(/<[^<>]+>|[\s\S]/g) ?? [];
}

export class KeyReader {
	bindings: Map<string, string>;
	pending: string[];
	count: string;

	constructor(bindings: Bindings) {
		this.bindings = new Map();
		for (const [sequence, name] of Object.entries(bindings)) {
			this.bindings.set(tokenize(sequence).join(""), name);
		}

		this.pending = [];
		this.count = "";
	}

	get buffer(): string {
		return this.count + this.pending.join("");
	}

	feed(key: string): Command | null {
		if (key === "<Esc>" && this.buffer) {
			this.reset();
			return null;
		}

		if (
			!this.pending.length && /^[0-9]$/.test(key) && (key !== "0" || this.count)
		) {
			this.count += key;
			return null;
		}

		this.pending.push(key);
		const sequence = this.pending.join("");
		const name = this.bindings.get(sequence);
		if (name !== undefined) {
			const count = this.count ? parseInt(this.count, 10) : null;
			this.reset();
			return {name, count};
		}

		for (const bound of this.bindings.keys()) {
			if (bound.startsWith(sequence)) {
				return null;
			}
		}

		this.reset();
		return null;
	}

	reset(): void {
		this.pending = [];
		this.count = "";
	}
}

export const PAGER_BINDINGS: Bindings = {
	j: "down",
	"<Down>": "down",
	"<CR>": "down",
	"<C-e>": "down",
	k: "up",
	"<Up>": "up",
	"<C-y>": "up",
	"<C-d>": "half-down",
	"<C-u>": "half-up",
	"<C-f>": "page-down",
	"<Space>": "page-down",
	"<PageDown>": "page-down",
	"<C-b>": "page-up",
	b: "page-up",
	"<PageUp>": "page-up",
	gg: "top",
	"<Home>": "top",
	G: "bottom",
	"<End>": "bottom",
	q: "quit",
	ZZ: "quit",
	r: "reply",
	a: "archive",
	dd: "delete",
	U: "unread",
};

export const MAILBOX_BINDINGS: Bindings = {
	j: "down",
	"<Down>": "down",
	"<C-n>": "down",
	k: "up",
	"<Up>": "up",
	"<C-p>": "up",
	"<C-d>": "half-down",
	"<C-u>": "half-up",
	"<C-f>": "page-down",
	"<PageDown>": "page-down",
	"<C-b>": "page-up",
	"<PageUp>": "page-up",
	gg: "top",
	"<Home>": "top",
	G: "bottom",
	"<End>": "bottom",
	"<CR>": "open",
	l: "open",
	"<Right>": "open",
	c: "compose",
	r: "reply",
	a: "archive",
	dd: "delete",
	U: "unread",
	u: "undo",
	gt: "next-folder",
	gT: "previous-folder",
	"/": "search",
	":": "command",
	"<Esc>": "clear",
	q: "quit",
};
