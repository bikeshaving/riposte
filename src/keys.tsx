import type {Children} from "@b9g/crank";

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
	O: "open-elsewhere",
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
	O: "open-elsewhere",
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

/**
 * Every action a key can run, by where it runs, with the default keys and
 * the user's changes to them. The key readers, the help screen and the
 * settings page all read from here, so they agree.
 */

export type KeyContext = "mailbox" | "folders" | "reader";

export const KEY_CONTEXTS: Array<{context: KeyContext; title: string}> = [
	{context: "mailbox", title: "Mailbox"},
	{context: "folders", title: "Folders"},
	{context: "reader", title: "Reading an email"},
];

/**
 * The keys the user chose for an action, replacing its default keys.
 * Only actions that differ from the defaults are kept, so a later change
 * to a default still reaches everyone who left that action alone.
 */
export type KeyOverrides =
	Partial<Record<KeyContext, Record<string, string[]>>>;

export interface Action {
	name: string;
	label: string;
}

export interface ActionGroup {
	title: string;

	/** The group's name in the help screen's narrow left column. */
	short: string;
	actions: Action[];
}

export const DEFAULT_BINDINGS: Record<KeyContext, Bindings> = {
	mailbox: MAILBOX_BINDINGS,
	folders: FOLDER_BINDINGS,
	reader: PAGER_BINDINGS,
};

const GO: Action[] = [
	{name: "go-inbox", label: "inbox"},
	{name: "go-flagged", label: "starred"},
	{name: "go-drafts", label: "drafts"},
	{name: "go-sent", label: "sent"},
	{name: "go-archive", label: "all mail"},
	{name: "go-junk", label: "spam"},
	{name: "go-folder", label: "a folder by name"},
];

const ACCOUNTS: Action[] = Array.from(
	{length: 9},
	(_, i) => ({name: `account-${i + 1}`, label: `account ${i + 1}`}),
);

const WRITE: Action[] = [
	{name: "reply", label: "reply"},
	{name: "reply-all", label: "reply all"},
	{name: "forward", label: "forward"},
];

export const ACTIONS: Record<KeyContext, ActionGroup[]> = {
	mailbox: [
		{
			title: "Moving",
			short: "Moving",
			actions: [
				{name: "down", label: "down"},
				{name: "up", label: "up"},
				{name: "top", label: "top"},
				{name: "bottom", label: "bottom"},
				{name: "half-down", label: "half a page down"},
				{name: "half-up", label: "half a page up"},
				{name: "page-down", label: "page down"},
				{name: "page-up", label: "page up"},
				{name: "scroll-down", label: "scroll down"},
				{name: "scroll-up", label: "scroll up"},
				{name: "open", label: "open"},
				{name: "focus-folders", label: "folders"},
				{name: "toggle-folders", label: "folders and back"},
				{name: "toggle-sidebar", label: "show or hide folders"},
			],
		},
		{title: "Going to a folder", short: "Go to", actions: GO},
		{title: "Going to an account", short: "Accounts", actions: ACCOUNTS},
		{
			title: "Writing",
			short: "Writing",
			actions: [{name: "compose", label: "compose"}, ...WRITE],
		},
		{
			title: "Acting on conversations",
			short: "Acting",
			actions: [
				{name: "archive", label: "archive"},
				{name: "delete", label: "delete (asks first)"},
				{name: "spam", label: "spam or not spam"},
				{name: "move", label: "move to"},
				{name: "unread", label: "mark unread"},
				{name: "read", label: "mark read"},
				{name: "star", label: "star or unstar"},
				{name: "pick", label: "select and move down"},
				{name: "unsubscribe", label: "unsubscribe (asks)"},
				{name: "undo", label: "undo"},
			],
		},
		{
			title: "Other",
			short: "Other",
			actions: [
				{name: "search", label: "search"},
				{name: "clear", label: "clear search, selected"},
				{name: "toggle-plain", label: "HTML or plain text"},
				{name: "open-elsewhere", label: "open outside riposte"},
				{name: "refresh", label: "check for new mail"},
				{name: "command", label: "command line"},
				{name: "help", label: "keys"},
				{name: "quit", label: "quit"},
			],
		},
	],
	folders: [
		{
			title: "In the folders",
			short: "Folders",
			actions: [
				{name: "down", label: "down"},
				{name: "up", label: "up"},
				{name: "top", label: "top"},
				{name: "bottom", label: "bottom"},
				{name: "page-down", label: "page down"},
				{name: "page-up", label: "page up"},
				{name: "open", label: "open the folder"},
				{name: "toggle-folders", label: "back to the list"},
				{name: "toggle-sidebar", label: "show or hide folders"},
			],
		},
		{title: "Going to a folder", short: "Go to", actions: GO},
		{title: "Going to an account", short: "Accounts", actions: ACCOUNTS},
		{
			title: "Other",
			short: "Other",
			actions: [
				{name: "compose", label: "compose"},
				{name: "refresh", label: "check for new mail"},
				{name: "command", label: "command line"},
				{name: "help", label: "keys"},
				{name: "quit", label: "quit"},
			],
		},
	],
	reader: [
		{
			title: "Moving",
			short: "Moving",
			actions: [
				{name: "down", label: "scroll down"},
				{name: "up", label: "scroll up"},
				{name: "half-down", label: "half a page down"},
				{name: "half-up", label: "half a page up"},
				{name: "page-down", label: "page down"},
				{name: "page-up", label: "page up"},
				{name: "top", label: "top"},
				{name: "bottom", label: "bottom"},
				{name: "next-message", label: "next email"},
				{name: "previous-message", label: "previous email"},
				{name: "next-conversation", label: "next conversation"},
				{name: "previous-conversation", label: "previous conversation"},
				{name: "quit", label: "back to the list"},
			],
		},
		{title: "Writing", short: "Writing", actions: WRITE},
		{
			title: "Acting on the conversation",
			short: "Acting",
			actions: [
				{name: "archive", label: "archive"},
				{name: "delete", label: "delete (asks first)"},
				{name: "spam", label: "spam or not spam"},
				{name: "move", label: "move to"},
				{name: "unread", label: "mark unread"},
				{name: "star", label: "star or unstar"},
				{name: "unsubscribe", label: "unsubscribe (asks)"},
				{name: "undo", label: "undo"},
			],
		},
		{
			title: "The email",
			short: "Email",
			actions: [
				{name: "find", label: "find"},
				{name: "toggle-plain", label: "HTML or plain text"},
				{name: "images", label: "show or hide images"},
				{name: "allow-images", label: "always show images"},
				{name: "attachments", label: "attachments"},
				{name: "raw-headers", label: "headers"},
				{name: "raw-route", label: "delivery route"},
				{name: "raw-mime", label: "parts"},
				{name: "raw-source", label: "source"},
				{name: "checks", label: "sender checks"},
				{name: "open-elsewhere", label: "open outside riposte"},
			],
		},
		{
			title: "Other",
			short: "Other",
			actions: [
				{name: "refresh", label: "check for new mail"},
				{name: "help", label: "keys"},
			],
		},
	],
};

/** Actions that must keep a key, so the settings stay within reach. */
export const REQUIRED: Record<KeyContext, string[]> = {
	mailbox: ["command"],
	folders: [],
	reader: ["quit"],
};

/** Keys the settings page won't bind: they cancel, copy or quit. */
export const RESERVED = new Set(["<Esc>", "<C-c>", "<C-q>"]);

export function defaultKeys(context: KeyContext, action: string): string[] {
	return Object.entries(DEFAULT_BINDINGS[context])
		.filter(([, name]) => name === action)
		.map(([key]) => key);
}

export function keysFor(
	context: KeyContext,
	action: string,
	overrides: KeyOverrides = {},
): string[] {
	return overrides[context]?.[action] ?? defaultKeys(context, action);
}

/** The key table for a context once the user's changes are applied. */
export function bindingsFor(
	context: KeyContext,
	overrides: KeyOverrides = {},
): Bindings {
	const changed = overrides[context] ?? {};
	const bindings: Bindings = {};
	for (const [key, name] of Object.entries(DEFAULT_BINDINGS[context])) {
		if (!(name in changed)) {
			bindings[key] = name;
		}
	}

	for (const [name, keys] of Object.entries(changed)) {
		for (const key of keys) {
			bindings[key] = name;
		}
	}

	return bindings;
}

/** Gives an action new keys, dropping the change when it matches the default. */
export function setKeys(
	overrides: KeyOverrides,
	context: KeyContext,
	action: string,
	keys: string[],
): KeyOverrides {
	const changed = {...overrides[context]};
	const defaults = defaultKeys(context, action);
	if (
		keys.length === defaults.length && keys.every((k, i) => k === defaults[i])
	) {
		delete changed[action];
	} else {
		changed[action] = keys;
	}

	const next = {...overrides};
	if (Object.keys(changed).length) {
		next[context] = changed;
	} else {
		delete next[context];
	}

	return next;
}

export interface Clash {
	action: string;
	key: string;

	/** The same key, rather than one that starts the other. */
	same: boolean;
}

/**
 * The other actions a key would get in the way of: the same key, or one
 * that starts or is started by it, since a key reader can't tell `g` from
 * the start of `gg`.
 */
export function clashes(
	context: KeyContext,
	overrides: KeyOverrides,
	key: string,
	action: string,
): Clash[] {
	const typed = tokenize(key).join("");
	const found: Clash[] = [];
	for (const [bound, name] of Object.entries(bindingsFor(context, overrides))) {
		if (name === action) {
			continue;
		}

		const other = tokenize(bound).join("");
		if (other === typed) {
			found.push({action: name, key: bound, same: true});
		} else if (other.startsWith(typed) || typed.startsWith(other)) {
			found.push({action: name, key: bound, same: false});
		}
	}

	return found;
}

export function actionLabel(context: KeyContext, action: string): string {
	for (const group of ACTIONS[context]) {
		const found = group.actions.find((a) => a.name === action);
		if (found) {
			return found.label;
		}
	}

	return action;
}

const SHOWN: Record<string, string> = {
	"<CR>": "Enter",
	"<Esc>": "Esc",
	"<Space>": "Space",
	"<Tab>": "Tab",
	"<BS>": "Backspace",
	"<Down>": "Down",
	"<Up>": "Up",
	"<Left>": "Left",
	"<Right>": "Right",
	"<PageDown>": "PageDown",
	"<PageUp>": "PageUp",
	"<Home>": "Home",
	"<End>": "End",
	"<lt>": "<",
};

/** A key as people write it: `<C-r>` is Ctrl+R. */
export function showKey(key: string): string {
	return tokenize(key)
		.map((token) => {
			if (SHOWN[token]) {
				return SHOWN[token];
			}

			const chord = /^<([CM])-(.+)>$/.exec(token);
			if (chord) {
				const name = SHOWN[`<${chord[2]}>`] ?? chord[2];
				return `${chord[1] === "C" ? "Ctrl" : "Alt"}+${
					name.length === 1 ? name.toUpperCase() : name
				}`;
			}

			return token;
		})
		.join(tokenize(key).some((t) => t.length > 1) ? " " : "");
}

export interface HelpEntry {
	/** Up to two keys, as people write them. */
	keys: string[];
	label: string;
}

export interface HelpGroup {
	title: string;
	entries: HelpEntry[];
}

/** The widest pair of keys the help screen shows before keeping only one. */
export const HELP_KEYS = 9;

/**
 * The help screen for a context: each group's actions with their first
 * one or two keys, leaving out actions with no key.
 */
export function helpGroups(
	context: KeyContext,
	overrides: KeyOverrides,
	skip: string[] = [],
): HelpGroup[] {
	const groups: HelpGroup[] = [];
	for (const group of ACTIONS[context]) {
		const entries: HelpEntry[] = [];
		for (const action of group.actions) {
			const keys = keysFor(context, action.name, overrides).map(showKey);
			if (!keys.length || skip.includes(action.name)) {
				continue;
			}

			const two = keys.slice(0, 2);
			entries.push({
				keys: two.join(" ").length <= HELP_KEYS ? two : [keys[0]],
				label: action.label,
			});
		}

		if (entries.length) {
			groups.push({title: group.short, entries});
		}
	}

	return groups;
}

export const KBD_STYLE = `
	kbd { color: #6dc5d5; }
	.confirm kbd { color: inherit; font-weight: bold; }
`;

const OPEN = "";
const CLOSE = "";

/** Marks the keys written in backticks, so that showKeys can draw them. */
export function markKeys(text: string): string {
	return text.replace(/`([^`]+)`/g, `${OPEN}$1${CLOSE}`);
}

/** Draws each key that markKeys marked as a <kbd>. */
export function showKeys(text: string): Children {
	if (!text.includes(OPEN)) {
		return text;
	}

	return text.split(OPEN).map((part, i) => {
		const end = part.indexOf(CLOSE);
		return i === 0 || end < 0
			? part
			: [<kbd>{part.slice(0, end)}</kbd>, part.slice(end + 1)];
	});
}
