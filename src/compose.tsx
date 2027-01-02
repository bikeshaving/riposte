import type {Context, Element} from "@b9g/crank";
import type * as CrankEditable from "@b9g/crankeditable";
import type {Keyer} from "@b9g/revise/keyer.js";
import {Lexer, type Token, type Tokens} from "marked";

import {
	type Attachment,
	attachStart,
	completePath,
	formatSize,
	type PathChoice,
	readAttachment,
	safeName,
	SEND_LIMIT,
} from "./attachments.ts";
import {styleFromColumn} from "./column.ts";
import {keyName} from "./keys.tsx";
import {type Contact, formatContact, matchContacts} from "./people.ts";
import {MessageView, type ParserWindow, prepare} from "./render.tsx";
import {
	type Draft,
	messageHTML,
	parseAddress,
	splitAddresses,
	splitChips,
} from "./sending.ts";

export const ATTACH_STYLE = `
	.field.attach { flex-wrap: wrap; }
	.field.attach .chip { flex: none; margin-right: 1ch; white-space: nowrap; }
	.field.attach input { min-width: 20ch; }
	.attach-note { padding: 0 1ch 0 10ch; color: #ffd700; }
	.attach-note.bad { color: #ff5f5f; }
	.suggest .pick .folder { color: #6dc5d5; }
	.suggest .pick.selected .folder { color: #000000; }
`;

export interface AttachProps {
	files: Attachment[];
	home?: string;

	/** The folder riposte started in, where a bare file name is found. */
	cwd?: string;

	/** Goes up with each Ctrl+T, which starts a path to pick from. */
	opened?: number;
	onchange(files: Attachment[]): unknown;
	ondone(): unknown;
}

/** The Attach row of the editor: the files so far, and a path to add one. */
export function *Attach(
	this: Context<AttachProps>,
	props: AttachProps,
): Generator<Element> {
	// The input stays empty when Tab passes through it. Ctrl+T starts it in
	// the folder the last file came from, or at first the one riposte
	// started in, and Tab takes a suggestion only once you type or move
	// through them, so it otherwise goes on to the next field.
	let folder = attachStart(props.cwd, props.home);
	let value = "";
	let choices = null as PathChoice[] | null;
	let index = 0;
	let chosen = false;
	let opened = 0;
	let picked = false;
	let error = "";
	let asked = 0;

	const suggest = async () => {
		const mine = ++asked;
		const found = await completePath(value, props.home, props.cwd);
		if (mine === asked) {
			this.refresh(() => {
				choices = found.length ? found : null;
				index = 0;
			});
		}
	};

	const add = async (path: string) => {
		asked++;
		try {
			const file = await readAttachment(path, props.home, props.cwd);
			props.onchange([...props.files, file]);
			this.refresh(() => {
				folder = path.slice(0, path.lastIndexOf("/") + 1) || folder;
				value = "";
				choices = null;
				error = "";
			});
		} catch (failure) {
			this.refresh(() => {
				choices = null;
				error = failure instanceof Error ? failure.message : String(failure);
			});
		}
	};

	const take = (choice: PathChoice) => {
		if (choice.folder) {
			this.refresh(() => {
				value = choice.path;
				error = "";
			});
			void suggest();
		} else {
			void add(choice.path);
		}
	};

	// Suggestions that no longer match what is typed go at once, so Enter
	// can't take one of them before the new ones arrive.
	const oninput = (ev: Event) => {
		value = (ev.target as HTMLInputElement).value;
		error = "";
		picked = false;
		chosen = true;
		const typed = value.toLowerCase();
		const left = (choices ?? []).filter((choice) =>
			choice.path.toLowerCase().startsWith(typed));
		choices = left.length ? left : null;
		index = 0;
		void suggest();
	};

	const start = () => {
		chosen = false;
		if (!value) {
			this.refresh(() => value = folder);
		}

		void suggest();
	};

	const onkeydown = (ev: Event) => {
		const key = keyName(ev as KeyboardEvent);
		const input = ev.target as HTMLInputElement;
		if (key === "<C-t>" && !value) {
			start();
			return;
		}

		if (choices) {
			const count = choices.length;
			switch (key) {
				case "<Down>":
				case "<C-n>":
					ev.preventDefault();
					chosen = true;
					this.refresh(() => index = (index + 1) % count);
					return;
				case "<Up>":
				case "<C-p>":
					ev.preventDefault();
					chosen = true;
					this.refresh(() => index = (index - 1 + count) % count);
					return;
				case "<Tab>":
					if (chosen) {
						ev.preventDefault();
						take(choices[index]);
					}

					return;
				case "<CR>":
					ev.preventDefault();
					take(choices[index]);
					return;
				case "<Esc>":
					ev.preventDefault();
					asked++;
					this.refresh(() => choices = null);
					return;
			}
		}

		if (picked) {
			if (key === "<BS>" || key === "Delete") {
				ev.preventDefault();
				props.onchange(props.files.slice(0, -1));
				this.refresh(() => picked = false);
				return;
			}

			this.refresh(() => picked = false);
		}

		if (
			key === "<BS>" &&
			props.files.length &&
			input.selectionStart === 0 &&
			input.selectionEnd === 0
		) {
			ev.preventDefault();
			this.refresh(() => picked = true);
		} else if (key === "<CR>") {
			ev.preventDefault();
			if (value.trim() && !value.endsWith("/")) {
				void add(value);
			} else {
				props.ondone();
			}
		}
	};

	const onblur = () => {
		asked++;
		this.refresh(() => {
			if (value === folder) {
				value = "";
			}

			choices = null;
			picked = false;
		});
	};

	for (props of this) {
		if ((props.opened ?? 0) !== opened) {
			opened = props.opened ?? 0;
			chosen = false;
			value ||= folder;
			void suggest();
		}

		const total = props.files.reduce((sum, file) => sum + file.size, 0);
		yield (
			<>
				<div class="field attach">
					<label>Attach:</label>
					{props.files.map((file, i) => (
						<span
							class={picked && i === props.files.length - 1
								? "chip picked"
								: "chip"}
						>
							{" "}
							{safeName(file)}{" "}
							<span class="address">{formatSize(file.size)}</span>{" "}
						</span>
					))}
					<input
						value={value}
						spellcheck="false"
						oninput={oninput}
						onkeydown={onkeydown}
						onblur={onblur}
					/>
				</div>
				{error && <div class="attach-note bad">{error}</div>}
				{total > SEND_LIMIT && (
					<div class="attach-note">
						{`${formatSize(total)} in all. Most mail servers refuse an email over 25 MB.`}
					</div>
				)}
				{choices && (
					<div class="suggest">
						{choices.map((choice, i) => (
							<div class={i === index ? "pick selected" : "pick"}>
								<span class={choice.folder ? "name folder" : "name"}>
									{choice.name + (choice.folder ? "/" : "")}
								</span>
							</div>
						))}
					</div>
				)}
			</>
		);
	}
}

export const MARKDOWN_LINES_STYLE = `
	.text > div, .text > details > div { min-height: 1lh; }
	.text > div:not(.cursor) .mark,
	.text > details > div:not(.cursor) .mark { display: none; }
	.text .mark { color: #6c6c6c; }
	.text .h1 { color: #ff8700; font-weight: bold; text-decoration: underline; }
	.text .h2 { color: #ffaf00; font-weight: bold; }
	.text .h3, .text .h4, .text .h5, .text .h6 { color: #ffd700; font-weight: bold; }
	.text .quote { color: #8a8a8a; }
	.text .level {
		display: inline-block;
		box-sizing: border-box;
		width: 100%;
		min-height: 1lh;
		border-left: 1px solid #5f5f5f;
		padding-left: 1ch;
	}
	.text > .bullet:not(.cursor)::before,
	.text > details > .bullet:not(.cursor)::before { content: "• "; color: #d7d7af; }
	.text > .task:not(.cursor) .box::before,
	.text > details > .task:not(.cursor) .box::before { content: "☐ "; color: #d7d7af; }
	.text > .task.done:not(.cursor) .box::before,
	.text > details > .task.done:not(.cursor) .box::before { content: "☑ "; color: #87af87; }
	.text .task.done .item { color: #808080; }
	.text .number { color: #d7d7af; }
	.text .table-row .pipe { color: #5f5f5f; }
	.text .table-rule { color: #5f5f5f; }
	.text > .rule:not(.cursor),
	.text > details > .rule:not(.cursor) { color: #5f5f5f; overflow: hidden; white-space: nowrap; }
	.text > .rule:not(.cursor)::before,
	.text > details > .rule:not(.cursor)::before {
		content: "────────────────────────────────────────────────────────────────────────";
	}
	.text .note .label { color: #8a8a8a; }
	.text .fence { color: #6dc5d5; }
	.text strong { font-weight: bold; }
	.text em { font-style: italic; }
	.text del { text-decoration: line-through; }
	.text code { color: #ff5f5f; }
	.text a { color: #6dc5d5; text-decoration: underline; }
`;

export interface Line {
	text: string;
	key: unknown;
}

export interface Drawn {
	text: string;
	fenced: boolean;
	element: Element;
}

export function renderMarkdownLines(
	lines: Line[],
	drawn?: Map<unknown, Drawn>,
): Element[] {
	let fenced = false;
	const seen = drawn && new Map<unknown, Drawn>();
	const elements = lines.map(({text, key}) => {
		const fence = text.startsWith("```") || text.startsWith("~~~");
		const previous = drawn && drawn.get(key);
		let element: Element;
		if (previous && previous.text === text && previous.fenced === fenced) {
			element = previous.element;
		} else if (fence) {
			element = (<div key={key} class="fence">{text}</div>);
		} else if (fenced) {
			element = (<div key={key} class="fence">{text || (<br />)}</div>);
		} else if (!text) {
			element = (
				<div key={key}>
					<br />
				</div>
			);
		} else {
			element = renderLine(text, key);
		}

		seen?.set(key, {text, fenced, element});
		if (fence) {
			fenced = !fenced;
		}

		return element;
	});
	if (drawn && seen) {
		drawn.clear();
		for (const [key, entry] of seen) {
			drawn.set(key, entry);
		}
	}

	return elements;
}

function renderLine(text: string, key: unknown): Element {
	const heading = text.match(/^(#{1,6})\s+/);
	if (heading) {
		return (
			<div key={key} class={`h${heading[1].length}`}>
				<span class="mark">{heading[0]}</span>
				{renderInline(text.slice(heading[0].length))}
			</div>
		);
	}

	if (/^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/.test(text)) {
		return (
			<div key={key} class="rule">
				<span class="mark">{text}</span>
			</div>
		);
	}

	const quote = text.match(/^(?:>\s?)+/);
	if (quote) {
		return (
			<div key={key} class="quote">
				{renderLevels(quote[0].replace(/[^>]/g, "").length, [
					<span class="mark">{quote[0]}</span>,
					...renderInline(text.slice(quote[0].length)),
				])}
			</div>
		);
	}

	const task = text.match(/^(\s*)([-*+]\s+\[([ xX])\]\s+)/);
	if (task) {
		return (
			<div key={key} class={task[3] === " " ? "task" : "task done"}>
				{task[1]}
				<span class="box" />
				<span class="mark">{task[2]}</span>
				<span class="item">{renderInline(text.slice(task[0].length))}</span>
			</div>
		);
	}

	const number = text.match(/^(\s*)(\d{1,9}[.)])(\s+)/);
	if (number) {
		return (
			<div key={key}>
				{number[1]}
				<span class="number">{number[2]}</span>
				{number[3]}
				{renderInline(text.slice(number[0].length))}
			</div>
		);
	}

	if (/^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)+\|?\s*$/.test(text)) {
		return (<div key={key} class="table-rule">{text}</div>);
	}

	if (/^\s*\|.*\|\s*$/.test(text)) {
		return (
			<div key={key} class="table-row">
				{text
					.split(/(\|)/)
					.flatMap((part) =>
						part === "|" ? [<span class="pipe">|</span>] : renderInline(part),
					)}
			</div>
		);
	}

	const note = text.match(/^\[\^[^\]\s]+\]:\s*/);
	if (note) {
		return (
			<div key={key} class="note">
				<span class="label">{note[0]}</span>
				{renderInline(text.slice(note[0].length))}
			</div>
		);
	}

	const bullet = text.match(/^(\s*)([-*+])(\s+)/);
	if (bullet) {
		return (
			<div key={key} class="bullet">
				{bullet[1]}
				<span class="mark">{bullet[2] + bullet[3]}</span>
				{renderInline(text.slice(bullet[0].length))}
			</div>
		);
	}

	return (<div key={key}>{renderInline(text)}</div>);
}

function renderLevels(
	depth: number,
	content: Array<Element | string>,
): Element {
	return (
		<span class="level">
			{depth > 1 ? renderLevels(depth - 1, content) : content}
		</span>
	);
}

const WRAPPERS: Record<string, string> = {
	strong: "strong",
	em: "em",
	del: "del",
	link: "a",
};

export function renderInline(text: string): Array<Element | string> {
	if (!text) {
		return [];
	}

	const tokens = Lexer.lexInline(text);
	if (tokens.map((token) => token.raw).join("") !== text) {
		return [text];
	}

	return tokens.flatMap(renderToken);
}

function renderToken(token: Token): Array<Element | string> {
	if (token.type === "codespan") {
		const {raw, text} = token as Tokens.Codespan;
		const start = raw.indexOf(text);
		if (start === -1) {
			return [raw];
		}

		return [
			<code>
				<span class="mark">{raw.slice(0, start)}</span>
				{text}
				<span class="mark">{raw.slice(start + text.length)}</span>
			</code>,
		];
	}

	if (token.type === "escape") {
		return [
			<span>
				<span class="mark">{token.raw[0]}</span>
				{token.raw.slice(1)}
			</span>,
		];
	}

	const Tag = WRAPPERS[token.type];
	const children = "tokens" in token ? token.tokens : undefined;
	if (!Tag || !children) {
		return [token.raw];
	}

	const inner = children.map((child) => child.raw).join("");
	const start = token.raw.indexOf(inner);
	if (start === -1) {
		return [token.raw];
	}

	const before = token.raw.slice(0, start);
	const after = token.raw.slice(start + inner.length);
	return [
		<Tag>
			<span class="mark">{before}</span>
			{children.flatMap(renderToken)}
			<span class="mark">{after}</span>
		</Tag>,
	];
}

export interface TextChange {
	value: string;
	cursor: number;
}

const ITEM = /^(\s*)(?:([-*+])(\s+)(\[[ xX]\]\s+)?|(\d{1,9})([.)])(\s+))/;
const INDENT = "  ";

function lineAround(value: string, at: number): {start: number; end: number} {
	const start = value.lastIndexOf("\n", at - 1) + 1;
	const next = value.indexOf("\n", at);
	return {start, end: next < 0 ? value.length : next};
}

function nextMarker(line: string): {marker: string; next: string} | null {
	const item = line.match(ITEM);
	if (item) {
		const [marker, indent, bullet, space, task, number, delimiter, gap] = item;
		const next = bullet
			? `${indent}${bullet}${space}${task ? "[ ] " : ""}`
			: `${indent}${Number(number) + 1}${delimiter}${gap}`;
		return {marker, next};
	}

	return null;
}

export function continueBlock(
	value: string,
	start: number,
	end: number,
): TextChange | null {
	if (start !== end) {
		return null;
	}

	const line = lineAround(value, start);
	const text = value.slice(line.start, line.end);
	const found = nextMarker(text);
	if (!found || start - line.start < found.marker.length) {
		return null;
	}

	if (!text.slice(found.marker.length).trim()) {
		return {
			value: value.slice(0, line.start) + value.slice(line.end),
			cursor: line.start,
		};
	}

	const insert = `\n${found.next}`;
	return {
		value: value.slice(0, start) + insert + value.slice(end),
		cursor: start + insert.length,
	};
}

export function indentItem(
	value: string,
	start: number,
	end: number,
	outdent: boolean,
): TextChange | null {
	const first = lineAround(value, start);
	const last = lineAround(value, end);
	const lines = value.slice(first.start, last.end).split("\n");
	if (!lines.every((line) => ITEM.test(line))) {
		return null;
	}

	let shift = 0;
	const changed = lines.map((line, i) => {
		if (!outdent) {
			shift += i === 0 ? INDENT.length : 0;
			return INDENT + line;
		}

		const removed = line.startsWith("\t")
			? 1
			: line.length - line.replace(/^ {1,2}/, "").length;
		shift -= i === 0 ? removed : 0;
		return line.slice(removed);
	});
	const joined = changed.join("\n");
	if (joined === lines.join("\n")) {
		return null;
	}

	return {
		value: value.slice(0, first.start) + joined + value.slice(last.end),
		cursor: Math.max(first.start, start + shift),
	};
}

export const COMPOSE_STYLE = `
	.compose { display: flex; flex-direction: column; flex: 1; min-height: 0; }
	.fields { border-bottom: 1px solid #444444; }
	.field { display: flex; padding: 0 1ch; }
	.field label { width: 9ch; flex: none; color: #808080; }
	.field.subject input { font-weight: bold; }
	.field .value { flex: 1; color: #bcbcbc; }
	.field.from { outline: none; }
	.field.from:focus { background-color: #1c1c1c; }
	.field.from:focus-visible { outline: none; }
	.field .hint { color: #6c6c6c; }
	.field input { flex: 1; border: none; background-color: transparent; color: inherit; }
	.field input:focus { background-color: #1c1c1c; }
	.field content-area { flex: 1; min-width: 0; }
	.recipients { outline: none; white-space: pre-wrap; }
	.recipients:focus { background-color: #1c1c1c; }
	.chip { background-color: #3a3a3a; color: #e4e4e4; }
	.chip.bad { background-color: #5f0000; }
	.chip .address { color: #9e9e9e; }
	.chip.picked { background-color: #d0d0d0; color: #000000; }
	.chip.picked .address { color: #4e4e4e; }
	.suggest .pick { display: flex; padding: 0 1ch 0 10ch; white-space: nowrap; }
	.suggest .pick .name { width: 24ch; flex: none; overflow: hidden; text-overflow: ellipsis; margin-right: 2ch; }
	.suggest .pick .address { color: #808080; overflow: hidden; text-overflow: ellipsis; }
	.suggest .pick.selected { background-color: #d0d0d0; color: #000000; }
	.suggest .pick.selected .address { color: #444444; }
	.panes { flex: 1; min-height: 0; overflow: auto; }
	.editor { min-height: 6lh; padding: 0 1ch; }
	.editor.hidden { display: none; }
	.editor .text { outline: none; white-space: pre-wrap; overflow-wrap: anywhere; }
	.quote-fold > summary { color: #8a8a8a; cursor: pointer; }
	${MARKDOWN_LINES_STYLE}
	${ATTACH_STYLE}
	.preview { min-height: 6lh; padding: 0 1ch; }
	.compose .status { display: flex; background-color: #262626; color: #9e9e9e; padding: 0 1ch; white-space: nowrap; overflow: hidden; }
	.compose .status > span:first-child { min-width: 0; overflow: hidden; text-overflow: ellipsis; }
	.compose .spacer { flex: 1; }
	${styleFromColumn(".compose .status", ".fields, .panes > *")}
`;

const PREVIEW_DELAY = 150;

let editable: typeof CrankEditable | null = null;

export async function loadEditor(): Promise<void> {
	editable ??= await import("@b9g/crankeditable");
}

export interface ComposeProps {
	draft: Draft;
	from: string;
	identities?: string[];
	window: ParserWindow;
	keys: EventTarget;
	contacts?: Contact[] | null;
	inline?: boolean;
	onsend(): unknown;
	onclose(): unknown;

	/** Ctrl+S: saves the draft and keeps writing. */
	onsave?(): unknown;

	/** Ctrl+D: deletes the draft, after asking. */
	ondelete?(): unknown;
}

export function *Compose(
	this: Context<ComposeProps>,
	props: ComposeProps,
): Generator<Element> {
	if (!editable) {
		throw new Error("Call loadEditor() before rendering Compose");
	}

	const {EditableState} = editable;
	const {draft} = props;
	const state = new EditableState({value: withNewline(draft.body)});
	let showPreview = false;
	let quoteOpen = false;
	let attaching = false;
	let opened = 0;
	let root: HTMLElement | null = null;
	const listeners = new Set<() => unknown>();
	const subscribe = (listener: () => unknown) => {
		listeners.add(listener);
		return () => listeners.delete(listener);
	};

	const bodyArea = () =>
		root && root.querySelector<ContentArea>(".editor content-area");
	const focusBody = () => {
		const text = root && root.querySelector<HTMLElement>(".text");
		text?.focus();
	};

	// Where the cursor was in the body when it last had the focus. Focus
	// alone would put it at the first text, which in a reply is the quote.
	let bodyCursor = null as number | null;
	const rememberCursor = () => {
		const area = bodyArea();
		if (area && area.ownerDocument.activeElement === area.firstElementChild) {
			bodyCursor = area.getSelectionRange().start;
		}
	};

	const enterBody = () => {
		const cursor = bodyCursor ?? writtenPart(state.value).length;
		focusBody();
		bodyArea()?.setSelectionRange(cursor, cursor);
	};

	const document = globalThis.document;
	document.addEventListener("selectionchange", rememberCursor);
	this.cleanup(() =>
		document.removeEventListener("selectionchange", rememberCursor),
	);

	const toggleQuote = () => {
		const fold = root && root.querySelector(".quote-fold");
		const selection = fold && fold.ownerDocument.getSelection();
		if (quoteOpen && fold && selection && fold.contains(selection.focusNode)) {
			const before = fold.previousElementSibling;
			if (before) {
				const document = fold.ownerDocument;
				const walker = document.createTreeWalker(before, 4);
				let last: Node | null = null;
				for (let node = walker.nextNode(); node; node = walker.nextNode()) {
					last = node;
				}

				if (last && last.nodeValue) {
					selection.collapse(last, last.nodeValue.length);
				} else {
					selection.collapse(before, 0);
				}
			}
		}

		this.refresh(() => quoteOpen = !quoteOpen);
	};

	const step = (by: number) => {
		if (!root) {
			return;
		}

		const stops = [
			root.querySelector<HTMLElement>(".field.from[tabindex]"),
			root.querySelector<HTMLElement>('.recipients[data-name="to"]'),
			root.querySelector<HTMLElement>('.recipients[data-name="cc"]'),
			root.querySelector<HTMLElement>('.recipients[data-name="bcc"]'),
			root.querySelector<HTMLElement>(".field.subject input"),
			root.querySelector<HTMLElement>(".field.attach input"),
			showPreview ? null : root.querySelector<HTMLElement>(".text"),
		].filter((stop): stop is HTMLElement => !!stop);
		const focused = root.ownerDocument.activeElement;
		const at = stops.findIndex((stop) => stop === focused);
		const next = at < 0
			? (by > 0 ? 0 : stops.length - 1)
			: (at + by + stops.length) % stops.length;
		const stop = stops[next];
		if (stop && stop.classList.contains("text")) {
			enterBody();
		} else {
			stop?.focus();
		}
	};

	const attach = () => {
		this.after(() => {
			const input =
				root && root.querySelector<HTMLElement>(".field.attach input");
			input?.focus();
		});
		this.refresh(() => {
			attaching = true;
			opened++;
			showPreview = false;
		});
	};

	let blind = false;
	const addBcc = () => {
		this.after(() => {
			const field =
				root && root.querySelector<HTMLElement>('.recipients[data-name="bcc"]');
			field?.focus();
		});
		this.refresh(() => {
			blind = true;
			showPreview = false;
		});
	};

	const onattached = (files: Attachment[]) => {
		this.refresh(() => draft.attachments = files);
	};

	const onkeydown = (ev: Event) => {
		if (ev.defaultPrevented) {
			return;
		}

		const focused = root && root.ownerDocument.activeElement;
		if (
			props.inline &&
			focused &&
			focused !== focused.ownerDocument.body &&
			!root!.contains(focused)
		) {
			return;
		}

		switch (keyName(ev as KeyboardEvent)) {
			case "<Esc>":
				ev.preventDefault();
				props.onclose();
				break;
			case "<C-CR>":
			case "<C-g>":
				ev.preventDefault();
				props.onsend();
				break;
			case "<C-s>":
				ev.preventDefault();
				props.onsave?.();
				break;
			case "<C-p>":
				ev.preventDefault();
				if (showPreview) {
					this.after(focusBody);
				}

				this.refresh(() => showPreview = !showPreview);
				break;
			case "<C-o>":
				ev.preventDefault();
				toggleQuote();
				break;
			case "<C-t>":
				ev.preventDefault();
				attach();
				break;
			case "<C-b>":
				ev.preventDefault();
				addBcc();
				break;
			case "<C-d>":
				if (props.ondelete) {
					ev.preventDefault();
					props.ondelete();
				}

				break;
			case "<Tab>":
				ev.preventDefault();
				step((ev as KeyboardEvent).shiftKey ? -1 : 1);
				break;
		}
	};

	const onchange = () => {
		draft.body = state.value;
		for (const listener of listeners) {
			listener();
		}
	};

	const focusRecipients = () => {
		const field = root && root.querySelector<HTMLElement>(".recipients");
		field?.focus();
	};

	let picking = false;
	const sendingAs = () => draft.from || props.from;
	const fromList = () =>
		props.identities && props.identities.length
			? props.identities
			: [props.from];
	const onfromkeydown = (ev: Event) => {
		const key = keyName(ev as KeyboardEvent);
		const list = fromList();
		const step = ["<Down>", "<C-n>", "j"].includes(key)
			? 1
			: ["<Up>", "<C-p>", "k"].includes(key) ? -1 : 0;
		if (step) {
			ev.preventDefault();
			const at = list.findIndex((entry) =>
				parseAddress(entry) === parseAddress(sendingAs()));
			const next = list[(at + step + list.length) % list.length];
			this.refresh(
				() =>
				draft.from = parseAddress(next) === parseAddress(props.from)
					? undefined
					: next,
			);
		} else if (key === "<CR>") {
			ev.preventDefault();
			focusRecipients();
		}
	};

	const onfromfocus = () => this.refresh(() => picking = true);
	const onfromblur = () => this.refresh(() => picking = false);

	const subject = (ev: Event) => {
		draft.subject = (ev.target as HTMLInputElement).value;
	};

	const attachRoot = (el: HTMLElement) => {
		root = el;
	};

	const {keys} = props;
	keys.addEventListener("keydown", onkeydown);
	this.cleanup(() => keys.removeEventListener("keydown", onkeydown));

	let first = true;
	for (props of this) {
		if (first) {
			first = false;
			this.after(() => {
				if (!root) {
					return;
				}

				if (draft.to) {
					focusBody();
					const at = writtenPart(state.value).length;
					bodyArea()?.setSelectionRange(at, at);
				} else {
					root.querySelector<HTMLElement>(".recipients")?.focus();
				}
			});
		}

		yield (
			<div class={props.inline ? "compose inline" : "compose"} ref={attachRoot}>
				<div class="fields">
					<div class="list">
						<div
							class="field from"
							tabindex={fromList().length > 1 ? "0" : undefined}
							onkeydown={onfromkeydown}
							onfocus={onfromfocus}
							onblur={onfromblur}
						>
							<label>From:</label>
							<span class="value">{sendingAs()}</span>
							{picking &&
								<span class="hint"><kbd>↑</kbd><kbd>↓</kbd> to change</span>}
						</div>
						{picking && (
							<div class="suggest">
								{fromList().map((entry) => (
									<div
										class={parseAddress(entry) === parseAddress(sendingAs())
											? "pick selected"
											: "pick"}
									>
										<span class="address">{entry}</span>
									</div>
								))}
							</div>
						)}
						<Recipients
							name="to"
							value={draft.to}
							contacts={props.contacts}
							onchange={(value: string) => draft.to = value}
						/>
						<Recipients
							name="cc"
							value={draft.cc}
							contacts={props.contacts}
							onchange={(value: string) => draft.cc = value}
						/>
						{(blind || !!draft.bcc) && (
							<Recipients
								name="bcc"
								value={draft.bcc ?? ""}
								contacts={props.contacts}
								onchange={(value: string) => draft.bcc = value}
							/>
						)}
						<div class="field subject">
							<label>Subject:</label>
							<input value={draft.subject} oninput={subject} />
						</div>
						{(attaching || !!draft.attachments?.length) && (
							<Attach
								files={draft.attachments ?? []}
								opened={opened}
								onchange={onattached}
								ondone={enterBody}
							/>
						)}
					</div>
				</div>
				<div class="panes">
					<div class={showPreview ? "editor hidden" : "editor"}>
						<Body
							state={state}
							quoteOpen={quoteOpen}
							ontogglequote={toggleQuote}
							onchange={onchange}
						/>
					</div>
					{showPreview && (
						<Preview
							state={state}
							window={props.window}
							subscribe={subscribe}
						/>
					)}
				</div>
				<div class="status">
					<span>
						<kbd>Ctrl+G</kbd> send · <kbd>Esc</kbd>{" "}
						{props.inline
							? <>done · <kbd>Ctrl+W</kbd> switch</>
							: "close and keep"}
					</span>
					<span class="spacer" />
					<span>
						<kbd>Ctrl+P</kbd> {showPreview ? "edit" : "preview"} ·{" "}
						<kbd>Ctrl+T</kbd> attach
						{props.ondelete && <> · <kbd>Ctrl+D</kbd> delete</>}
					</span>
				</div>
			</div>
		);
	}
}

interface RecipientsProps {
	name: "to" | "cc" | "bcc";
	value: string;
	contacts?: Contact[] | null;
	onchange(value: string): unknown;
}

function person(entry: string): {name: string; address: string} {
	const trimmed = entry.trim().replace(/,$/, "").trim();
	const name = /<[^>]*>$/.test(trimmed)
		? trimmed.replace(/\s*<[^>]*>$/, "").replace(/^"|"$/g, "")
		: "";
	return {name, address: parseAddress(trimmed)};
}

function Person({entry}: {entry: string}): Element {
	const {name, address} = person(entry);
	return name
		? <>{name} <span class="address">{address}</span></>
		: <>{address}</>;
}

function *Recipients(
	this: Context<RecipientsProps>,
	props: RecipientsProps,
): Generator<Element> {
	const {EditableState, Editable} = editable!;
	const initial = splitChips(props.value).rest.trim()
		? `${props.value.trimEnd()}, `
		: props.value;
	const state = new EditableState({value: `${initial}\n`});
	let suggest = null as {items: Contact[]; index: number} | null;
	let picked = null as number | null;
	let text: HTMLElement | null = null;
	const listText = () => state.value.replace(/\n$/, "");
	const area = () => text && text.parentElement as ContentArea | null;

	const suggestNow = () => {
		const list = listText();
		const {chips, rest} = splitChips(list);
		const token = rest.trim();
		const focused = !!text && text.ownerDocument.activeElement === text;
		const items = focused && props.contacts && token && !token.includes("<")
			? matchContacts(props.contacts, token, {
				skip: splitAddresses(chips.join("")).map(parseAddress),
			})
			: [];
		const typed = token.toLowerCase();
		suggest = items.length && !items.some((item) => item.address === typed)
			? {items, index: 0}
			: null;
	};

	const setList = (list: string, cursor = list.length) => {
		state.setValue(`${list}\n`);
		props.onchange(list);
		this.refresh(() => {
			suggest = null;
			picked = null;
		});
		area()?.setSelectionRange(cursor, cursor);
	};

	const edit = (index: number) => {
		const {chips, rest} = splitChips(listText());
		const entry = chips[index].trim().replace(/,$/, "").trim();
		const others = chips.filter((_, i) => i !== index).join("");
		const typed = rest.trim() ? `${rest.trim()}, ` : "";
		setList(others + typed + entry);
		text?.focus();
	};

	const accept = () => {
		if (suggest) {
			const done = splitAddresses(splitChips(listText()).chips.join(""));
			const picked = formatContact(suggest.items[suggest.index]);
			setList([...done, picked].join(", ") + ", ");
		}
	};

	const commit = () => {
		const list = listText();
		if (splitChips(list).rest.trim()) {
			setList(`${list.trimEnd()}, `);
		}
	};

	const onkeydown = (ev: Event) => {
		const range = area()?.getSelectionRange();
		const key = keyName(ev as KeyboardEvent);
		if (suggest) {
			const count = suggest.items.length;
			switch (key) {
				case "<Down>":
				case "<C-n>":
					ev.preventDefault();
					this.refresh(() => suggest!.index = (suggest!.index + 1) % count);
					return;
				case "<Up>":
				case "<C-p>":
					ev.preventDefault();
					this.refresh(() =>
						suggest!.index = (suggest!.index - 1 + count) % count);
					return;
				case "<Tab>":
				case "<CR>":
					ev.preventDefault();
					accept();
					return;
				case "<Esc>":
					ev.preventDefault();
					this.refresh(() => suggest = null);
					return;
			}
		}

		if (picked !== null) {
			const index = picked;
			if (key === "<BS>" || key === "Delete") {
				ev.preventDefault();
				const list = listText();
				const {chips} = splitChips(list);
				const at = chips.slice(0, index).join("").length;
				setList(list.slice(0, at) + list.slice(at + chips[index].length), at);
				return;
			}

			this.refresh(() => picked = null);
			if (key === "<CR>" || key === "<Esc>") {
				ev.preventDefault();
				if (key === "<CR>") {
					edit(index);
				}

				return;
			}
		}

		const step = key === "<BS>" || key === "<Left>" || key === "<Right>";
		if (step && range && range.start === range.end) {
			const list = listText();
			let at = 0;
			for (const [index, raw] of splitChips(list).chips.entries()) {
				const next = at + raw.length;
				if (key === "<Right>" ? range.start === at : range.start === next) {
					ev.preventDefault();
					if (key === "<BS>") {
						this.refresh(() => picked = index);
					} else {
						const to = key === "<Left>" ? at : next;
						area()!.setSelectionRange(to, to);
					}

					return;
				}

				at = next;
			}
		}

		if (key === "<CR>") {
			ev.preventDefault();
			commit();
		} else if (key === "<Tab>") {
			commit();
		}
	};

	const onfocus = () => {
		const end = listText().length;
		area()?.setSelectionRange(end, end);
	};

	const onblur = () => {
		if (suggest || picked !== null) {
			this.refresh(() => {
				suggest = null;
				picked = null;
			});
		}
	};

	this.addEventListener("statechange", () => {
		const list = listText();
		if (list.includes("\n")) {
			setList(list.replace(/\s*\n\s*/g, ", "));
			return;
		}

		const {chips, rest} = splitChips(list);
		if (chips.some((raw) => !raw.endsWith(" "))) {
			const cursor = area()?.getSelectionRange().start ?? list.length;
			let moved = cursor;
			let at = 0;
			for (const raw of chips) {
				at += raw.length;
				if (!raw.endsWith(" ") && at <= cursor) {
					moved++;
				}
			}

			setList(
				chips.map((raw) => raw.endsWith(" ") ? raw : `${raw} `).join("") + rest,
				moved,
			);
			return;
		}

		props.onchange(list);
		this.refresh(suggestNow);
	});

	let known = props.contacts;
	for (props of this) {
		if (props.contacts !== known) {
			known = props.contacts;
			suggestNow();
		}

		const {chips, rest} = splitChips(listText());
		let offset = 0;
		const shown = chips.map((raw, index) => {
			const at = offset;
			offset += raw.length;
			if (raw.trim() === ",") {
				return raw;
			}

			const bad = !parseAddress(raw.trim().replace(/,$/, "")).includes("@");
			const body = raw.replace(/ +$/, "");
			const classes = ["chip", bad && "bad", index === picked && "picked"]
				.filter(Boolean).join(" ");
			return (
				<>
					<span
						key={state.keyer.keyAt(at)}
						class={classes}
						contenteditable="false"
						data-content={body}
						onclick={() => edit(index)}
					>
						{" "}
						<Person entry={raw} />{" "}
					</span>
					{raw.slice(body.length)}
				</>
			);
		});
		yield (
			<>
				<div class="field">
					<label>
						{props.name === "to" ? "To:" : props.name === "cc" ? "Cc:" : "Bcc:"}
					</label>
					<Editable state={state}>
						<div
							class="recipients"
							contenteditable="true"
							spellcheck="false"
							data-name={props.name}
							ref={(el: HTMLElement) => text = el}
							onkeydown={onkeydown}
							onfocus={onfocus}
							onblur={onblur}
						>
							{shown}
							{rest}
						</div>
					</Editable>
				</div>
				{suggest && (
					<div class="suggest">
						{suggest.items.map((contact, i) => (
							<div class={i === suggest!.index ? "pick selected" : "pick"}>
								<span class="name">{contact.name || contact.address}</span>
								{contact.name && (
									<span class="address">{contact.address}</span>
								)}
							</div>
						))}
					</div>
				)}
			</>
		);
	}
}

interface PreviewProps {
	state: InstanceType<typeof CrankEditable.EditableState>;
	window: ParserWindow;
	subscribe(listener: () => unknown): () => unknown;
}

function *Preview(
	this: Context<PreviewProps>,
	props: PreviewProps,
): Generator<Element> {
	let timer: ReturnType<typeof setTimeout> | undefined;
	const unsubscribe = props.subscribe(() => {
		clearTimeout(timer);
		timer = setTimeout(() => this.refresh(), PREVIEW_DELAY);
	});
	this.cleanup(() => {
		unsubscribe();
		clearTimeout(timer);
	});
	for (props of this) {
		const {document: mail} = prepare(
			props.window,
			messageHTML(props.state.value),
		);
		yield (
			<div class="preview">
				<MessageView mail={mail} />
			</div>
		);
	}
}

interface BodyProps {
	state: InstanceType<typeof CrankEditable.EditableState>;
	quoteOpen: boolean;
	ontogglequote(): unknown;
	onchange(): unknown;
}

function *Body(this: Context<BodyProps>, props: BodyProps): Generator<Element> {
	const Editable = editable!.CrankEditable;
	let text: HTMLElement | null = null;
	let marked: HTMLElement | null = null;
	const drawn = new Map<unknown, Drawn>();
	const markCursorLine = () => {
		if (!text) {
			return;
		}

		const document = text.ownerDocument;
		let line: Node | null = null;
		if (document.activeElement === text) {
			line = document.getSelection()?.focusNode ?? null;
			while (
				line &&
				line.parentNode !== text &&
				(line.parentNode as HTMLElement | null)?.localName !== "details"
			) {
				line = line.parentNode;
			}
		}

		if (marked && marked !== line) {
			marked.classList.remove("cursor");
		}

		marked = line instanceof text.ownerDocument.defaultView!.Element
			? line as HTMLElement
			: null;
		if (marked && !marked.classList.contains("cursor")) {
			marked.classList.add("cursor");
		}
	};

	const onkeydown = (ev: Event) => {
		const key = keyName(ev as KeyboardEvent);
		const area = text && text.parentElement as ContentArea | null;
		if (
			!area ||
			area.localName !== "content-area" ||
			(key !== "<CR>" && key !== "<C-j>" && key !== "<Tab>")
		) {
			return;
		}

		const {start, end} = area.getSelectionRange();
		const value = props.state.value;
		const change = key === "<Tab>"
			? indentItem(value, start, end, (ev as KeyboardEvent).shiftKey)
			: continueBlock(value, start, end) ??
				(key === "<C-j>"
					? {
						value: value.slice(0, start) + "\n" + value.slice(end),
						cursor: start + 1,
					}
					: null);
		if (!change) {
			return;
		}

		ev.preventDefault();
		props.state.setValue(change.value);
		this.refresh(() => props.onchange());
		area.setSelectionRange(change.cursor, change.cursor);
	};

	const attachText = (el: HTMLElement) => {
		text = el;
		el.addEventListener("blur", markCursorLine);
		el.addEventListener("keydown", onkeydown);
	};

	this.addEventListener("statechange", () =>
		this.refresh(() => props.onchange()),
	);
	const document = globalThis.document;
	document.addEventListener("selectionchange", markCursorLine);
	this.cleanup(() =>
		document.removeEventListener("selectionchange", markCursorLine),
	);
	let region = undefined as QuoteRegion | null | undefined;
	for (props of this) {
		this.after(markCursorLine);
		const lines = splitLines(props.state.value, props.state.keyer);
		if (region === undefined) {
			region = findQuote(lines);
		}

		yield (
			<Editable state={props.state}>
				<div
					class="text"
					contenteditable="true"
					spellcheck="false"
					ref={attachText}
				>
					{foldQuote(
						lines,
						renderMarkdownLines(lines, drawn),
						region,
						props.quoteOpen,
						props.ontogglequote,
					)}
				</div>
			</Editable>
		);
	}
}

interface ContentArea extends HTMLElement {
	getSelectionRange(): {start: number; end: number};
	setSelectionRange(start: number, end: number): void;
}

interface QuoteRegion {
	start: unknown;
	end: unknown;
}

function findQuote(lines: Line[]): QuoteRegion | null {
	const start = lines.findIndex(
		({text}, i) =>
			/^On .+ wrote:$/.test(text) &&
			lines
				.slice(i + 1)
				.every((line) => !line.text || line.text.startsWith(">")),
	);
	if (start < 0 || start === lines.length - 1) {
		return null;
	}

	return {start: lines[start].key, end: lines[lines.length - 1].key};
}

function foldQuote(
	lines: Line[],
	elements: Element[],
	region: QuoteRegion | null,
	open: boolean,
	ontoggle: () => unknown,
): Element[] {
	const start = region ? lines.findIndex(({key}) => key === region.start) : -1;
	if (start < 0) {
		return elements;
	}

	const found = lines.findIndex(({key}) => key === region!.end);
	const stop = found >= start ? found : lines.length - 1;
	if (stop === start) {
		return elements;
	}

	const quoted = stop - start;
	const who =
		lines[start].text
			.replace(/^.*, ([^,]+) wrote:$/, "$1").replace(/\s*<[^>]*>$/, "") ||
		"Someone";
	const onclick = (ev: Event) => {
		ev.preventDefault();
		ontoggle();
	};
	return [
		...elements.slice(0, start),
		<details key="quote" class="quote-fold" open={open}>
			<summary
				data-content=""
				contenteditable="false"
				tabindex="-1"
				onclick={onclick}
			>
				{`${who} wrote · ${quoted} ${
					quoted === 1 ? "line" : "lines"
				} · `}
				<kbd>Ctrl+O</kbd>
				{` to ${open ? "fold" : "show"}`}
			</summary>
			{elements.slice(start, stop + 1)}
		</details>,
		...elements.slice(stop + 1),
	];
}

export function writtenPart(value: string): string {
	const quote = /^On .+ wrote:$/m.exec(value);
	return (quote ? value.slice(0, quote.index) : value).trimEnd();
}

function withNewline(value: string): string {
	return value.endsWith("\n") ? value : value + "\n";
}

function splitLines(value: string, keyer: Keyer): Line[] {
	const lines = value.split("\n");
	lines.pop();
	let cursor = 0;
	return lines.map((text) => {
		const key = keyer.keyAt(cursor);
		cursor += text.length + 1;
		return {text, key};
	});
}
