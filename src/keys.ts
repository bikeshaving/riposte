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

export function tokenize(sequence: string): string[] {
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

	/** Whether the keys typed so far start a binding for one of `names`. */
	leadsTo(test: (name: string) => boolean): boolean {
		const typed = this.pending.join("");
		if (!typed) {
			return false;
		}

		for (const [sequence, name] of this.bindings) {
			if (sequence.startsWith(typed) && test(name)) {
				return true;
			}
		}

		return false;
	}
}

export const PAGER_BINDINGS: Bindings = {
	j: "down",
	"<Down>": "down",
	k: "up",
	"<Up>": "up",
	"<C-d>": "half-down",
	"<C-u>": "half-up",
	"<C-e>": "down",
	"<C-y>": "up",
	"<Space>": "page-down",
	"<PageDown>": "page-down",
	"<PageUp>": "page-up",
	"<Home>": "top",
	"<End>": "bottom",
	gg: "top",
	G: "bottom",
	h: "quit",
	"<Left>": "quit",
	n: "next-conversation",
	p: "previous-conversation",
	J: "next-message",
	K: "previous-message",
	q: "quit",
	"<Esc>": "quit",
	r: "reply",
	R: "reply-all",
	f: "forward",
	a: "archive",
	e: "archive",
	d: "delete",
	"#": "delete",
	U: "unread",
	s: "star",
	"!": "spam",
	v: "move",
	"/": "find",
	t: "toggle-plain",
	A: "attachments",
	i: "images",
	I: "allow-images",
	X: "unsubscribe",
	gh: "raw-headers",
	gr: "raw-route",
	gm: "raw-mime",
	gs: "raw-source",
	gc: "checks",
	u: "undo",
	"<C-r>": "refresh",
	"?": "help",
};

export const FOLDER_BINDINGS: Bindings = {
	j: "down",
	"<Down>": "down",
	k: "up",
	"<Up>": "up",
	"<PageDown>": "page-down",
	"<PageUp>": "page-up",
	"<Home>": "top",
	"<End>": "bottom",
	gg: "top",
	G: "bottom",
	l: "open",
	"<Right>": "open",
	"<CR>": "open",
	o: "open",
	"<C-w>": "toggle-folders",
	"<C-n>": "toggle-sidebar",
	"<Esc>": "toggle-folders",
	i: "go-inbox",
	s: "go-flagged",
	d: "go-drafts",
	t: "go-sent",
	a: "go-archive",
	"!": "go-junk",
	"/": "go-folder",
	gi: "go-inbox",
	gs: "go-flagged",
	gd: "go-drafts",
	gt: "go-sent",
	ga: "go-archive",
	"g!": "go-junk",
	"g/": "go-folder",
	g1: "account-1",
	g2: "account-2",
	g3: "account-3",
	g4: "account-4",
	g5: "account-5",
	g6: "account-6",
	g7: "account-7",
	g8: "account-8",
	g9: "account-9",
	q: "quit",
	"<C-r>": "refresh",
	c: "compose",
	":": "command",
	"?": "help",
};

export const MAILBOX_BINDINGS: Bindings = {
	j: "down",
	"<Down>": "down",
	k: "up",
	"<Up>": "up",
	h: "focus-folders",
	"<Left>": "focus-folders",
	l: "open",
	"<Right>": "open",
	"<C-d>": "half-down",
	"<C-u>": "half-up",
	"<C-e>": "scroll-down",
	"<C-y>": "scroll-up",
	"<PageDown>": "page-down",
	"<PageUp>": "page-up",
	"<Home>": "top",
	"<End>": "bottom",
	gg: "top",
	G: "bottom",
	"<CR>": "open",
	o: "open",
	c: "compose",
	r: "reply",
	R: "reply-all",
	f: "forward",
	a: "archive",
	e: "archive",
	d: "delete",
	"#": "delete",
	U: "unread",
	I: "read",
	s: "star",
	x: "pick",
	"!": "spam",
	X: "unsubscribe",
	v: "move",
	u: "undo",
	t: "toggle-plain",
	"<C-r>": "refresh",
	gi: "go-inbox",
	gs: "go-flagged",
	gd: "go-drafts",
	gt: "go-sent",
	ga: "go-archive",
	"g!": "go-junk",
	"g/": "go-folder",
	g1: "account-1",
	g2: "account-2",
	g3: "account-3",
	g4: "account-4",
	g5: "account-5",
	g6: "account-6",
	g7: "account-7",
	g8: "account-8",
	g9: "account-9",
	"<C-w>": "toggle-folders",
	"<C-n>": "toggle-sidebar",
	"/": "search",
	":": "command",
	q: "quit",
	"?": "help",
	"<Esc>": "clear",
};
