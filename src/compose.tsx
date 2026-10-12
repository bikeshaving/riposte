import type {Context, Element} from "@b9g/crank";
import type * as CrankEditable from "@b9g/crankeditable";
import type {Keyer} from "@b9g/revise/keyer.js";

import {type Contact, formatContact, matchContacts} from "./contacts.ts";
import {keyName} from "./keys.ts";
import {continueBlock, indentItem} from "./markdown-keys.ts";
import {
	type Drawn,
	type Line,
	MARKDOWN_LINES_STYLE,
	renderMarkdownLines,
} from "./markdown-lines.tsx";
import {MessageView} from "./message-view.tsx";
import {
	addressOf,
	type Draft,
	messageHTML,
	splitAddresses,
} from "./outgoing.ts";
import {type ParserWindow, prepare} from "./render.ts";

export const COMPOSE_STYLE = `
	.compose { display: flex; flex-direction: column; flex: 1; min-height: 0; }
	.fields { border-bottom: 1px solid #444444; }
	.fields .summary { display: flex; padding: 0 1ch; color: #bcbcbc; cursor: pointer; white-space: pre; }
	.fields .summary .label { color: #808080; margin-right: 1ch; }
	.fields .summary .subject { flex: 1; min-width: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; color: #ffffff; }
	.fields.collapsed .list { height: 0; overflow: hidden; }
	.fields:not(.collapsed) .summary { display: none; }
	.field { display: flex; padding: 0 1ch; }
	.field label { width: 9ch; color: #808080; }
	.field .value { flex: 1; color: #bcbcbc; }
	.field input { flex: 1; border: none; background-color: transparent; color: inherit; }
	.field input:focus { background-color: #1c1c1c; }
	.suggest .pick { display: flex; padding: 0 1ch 0 10ch; white-space: nowrap; }
	.suggest .pick .name { width: 24ch; flex: none; overflow: hidden; text-overflow: ellipsis; margin-right: 2ch; }
	.suggest .pick .address { color: #808080; overflow: hidden; text-overflow: ellipsis; }
	.suggest .pick.selected { background-color: #d0d0d0; color: #000000; }
	.suggest .pick.selected .address { color: #444444; }
	.panes { display: flex; flex: 1; min-height: 0; }
	.editor { flex: 1; overflow: auto; padding: 0 1ch; }
	.editor.hidden { display: none; }
	.editor .text { outline: none; white-space: pre-wrap; overflow-wrap: anywhere; }
	.quote-fold > summary { color: #8a8a8a; cursor: pointer; }
	${MARKDOWN_LINES_STYLE}
	.preview { flex: 1; overflow: auto; padding: 0 1ch; }
	.compose .status { display: flex; background-color: #262626; color: #9e9e9e; padding: 0 1ch; }
	.compose .spacer { flex: 1; }
`;

const PREVIEW_DELAY = 150;

let editable: typeof CrankEditable | null = null;

export async function loadEditor(): Promise<void> {
	editable ??= await import("@b9g/crankeditable");
}

export interface ComposeProps {
	draft: Draft;
	from: string;
	window: ParserWindow;
	keys: EventTarget;
	contacts?: Contact[] | null;
	onsend(): unknown;
	onclose(): unknown;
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
	let root: HTMLElement | null = null;
	const listeners = new Set<() => unknown>();
	const subscribe = (listener: () => unknown) => {
		listeners.add(listener);
		return () => listeners.delete(listener);
	};

	const focusBody = () => {
		const text = root && root.querySelector<HTMLElement>(".text");
		text?.focus();
	};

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

	const onkeydown = (ev: Event) => {
		if (ev.defaultPrevented) {
			return;
		}

		switch (keyName(ev as KeyboardEvent)) {
			case "<Esc>":
				ev.preventDefault();
				props.onclose();
				break;
			case "<C-CR>":
			case "<C-s>":
				ev.preventDefault();
				props.onsend();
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
		}
	};

	const onchange = () => {
		draft.body = state.value;
		for (const listener of listeners) {
			listener();
		}
	};

	let suggest = null as {field: "to" | "cc"; items: Contact[]; index: number} |
		null;

	const lastToken = (value: string) =>
		/,\s*$/.test(value) ? "" : splitAddresses(value).at(-1) ?? "";

	const suggestFor = (name: "to" | "cc", value: string) => {
		const token = lastToken(value);
		const items = props.contacts && token && !token.includes("<")
			? matchContacts(props.contacts, token, {
				skip: splitAddresses(value).slice(0, -1).map(addressOf),
			})
			: [];
		const typed = token.trim().toLowerCase();
		suggest = items.length && !items.some((item) => item.address === typed)
			? {field: name, items, index: 0}
			: null;
	};

	const field = (name: "to" | "cc" | "subject") => (ev: Event) => {
		const value = (ev.target as HTMLInputElement).value;
		draft[name] = value;
		if (name !== "subject") {
			this.refresh(() => suggestFor(name, value));
		} else if (suggest) {
			this.refresh(() => suggest = null);
		}
	};

	const accept = (input: HTMLInputElement) => {
		if (!suggest) {
			return;
		}

		const {field: name, items, index} = suggest;
		const entries = splitAddresses(draft[name]);
		if (!/,\s*$/.test(draft[name])) {
			entries.pop();
		}

		const value = [...entries, formatContact(items[index])].join(", ") + ", ";
		draft[name] = value;
		input.value = value;
		input.setSelectionRange(value.length, value.length);
		this.refresh(() => suggest = null);
	};

	const onfieldkeydown = (ev: Event) => {
		const input = ev.target as HTMLInputElement;
		const name = input.name as "to" | "cc";
		if (!suggest || suggest.field !== name) {
			return;
		}

		const count = suggest.items.length;
		switch (keyName(ev as KeyboardEvent)) {
			case "<Down>":
			case "<C-n>":
				ev.preventDefault();
				this.refresh(() => suggest!.index = (suggest!.index + 1) % count);
				break;
			case "<Up>":
			case "<C-p>":
				ev.preventDefault();
				this.refresh(() =>
					suggest!.index = (suggest!.index - 1 + count) % count);
				break;
			case "<Tab>":
			case "<CR>":
				ev.preventDefault();
				accept(input);
				break;
			case "<Esc>":
				ev.preventDefault();
				this.refresh(() => suggest = null);
				break;
		}
	};

	const onfieldblur = () => {
		if (suggest) {
			this.refresh(() => suggest = null);
		}
	};

	const suggestions = (name: "to" | "cc") =>
		suggest && suggest.field === name && (
			<div class="suggest">
				{suggest.items.map((contact, i) => (
					<div class={i === suggest!.index ? "pick selected" : "pick"}>
						<span class="name">{contact.name || contact.address}</span>
						{contact.name && <span class="address">{contact.address}</span>}
					</div>
				))}
			</div>
		);

	let fieldsOpen = !draft.to;
	const onfocusin = (ev: Event) => {
		const inFields = !!(ev.target as HTMLElement).closest(".fields");
		if (inFields !== fieldsOpen) {
			this.refresh(() => fieldsOpen = inFields);
		}
	};

	const openFields = () => {
		this.after(() => {
			const input = root && root.querySelector<HTMLElement>(".fields input");
			input?.focus();
		});
		this.refresh(() => fieldsOpen = true);
	};

	const attachRoot = (el: HTMLElement) => {
		root = el;
		el.addEventListener("focusin", (ev) => onfocusin(ev));
	};

	const nameOf = (list: string) =>
		list
			.split(",")
			.map((entry) =>
				entry.trim().replace(/\s*<[^>]*>$/, "").replace(/^"|"$/g, ""),
			)
			.filter(Boolean)
			.join(", ");

	const {keys} = props;
	keys.addEventListener("keydown", onkeydown);
	this.cleanup(() => keys.removeEventListener("keydown", onkeydown));

	let first = true;
	let known = props.contacts;
	for (props of this) {
		if (props.contacts !== known) {
			known = props.contacts;
			const active = globalThis.document.activeElement as
				HTMLInputElement | null;
			if (active && (active.name === "to" || active.name === "cc")) {
				suggestFor(active.name, active.value);
			}
		}

		if (first) {
			first = false;
			this.after(() => {
				if (!root) {
					return;
				}

				if (draft.to) {
					focusBody();
					const area = root.querySelector("content-area") as
						HTMLElement & {setSelectionRange(start: number, end: number): void};
					area.setSelectionRange(0, 0);
				} else {
					root.querySelector<HTMLElement>("input")?.focus();
				}
			});
		}

		yield (
			<div class="compose" ref={attachRoot}>
				<div class={fieldsOpen ? "fields" : "fields collapsed"}>
					<div class="summary" onclick={openFields}>
						<span class="label">To</span>
						<span>{nameOf(draft.to) || "(no recipient)"}</span>
						{draft.cc && <span>{` · Cc ${nameOf(draft.cc)}`}</span>}
						<span class="label">{"  · "}</span>
						<span class="subject">{draft.subject || "(no subject)"}</span>
					</div>
					<div class="list">
						<div class="field">
							<label>From:</label>
							<span class="value">{props.from}</span>
						</div>
						<div class="field">
							<label>To:</label>
							<input
								name="to"
								value={draft.to}
								oninput={field("to")}
								onkeydown={onfieldkeydown}
								onblur={onfieldblur}
							/>
						</div>
						{suggestions("to")}
						<div class="field">
							<label>Cc:</label>
							<input
								name="cc"
								value={draft.cc}
								oninput={field("cc")}
								onkeydown={onfieldkeydown}
								onblur={onfieldblur}
							/>
						</div>
						{suggestions("cc")}
						<div class="field">
							<label>Subject:</label>
							<input value={draft.subject} oninput={field("subject")} />
						</div>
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
					<span>Ctrl+S send · Esc close and keep</span>
					<span class="spacer" />
					<span>
						{showPreview
							? "Ctrl+P edit"
							: "Ctrl+P preview"} · Ctrl+O quote · Ctrl+Z undo
					</span>
				</div>
			</div>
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
			(key !== "<CR>" && key !== "<Tab>")
		) {
			return;
		}

		const {start, end} = area.getSelectionRange();
		const value = props.state.value;
		const change = key === "<CR>"
			? continueBlock(value, start, end)
			: indentItem(value, start, end, (ev as KeyboardEvent).shiftKey);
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
		const lines = linesOf(props.state.value, props.state.keyer);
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
				} · Ctrl+O to ${open ? "fold" : "show"}`}
			</summary>
			{elements.slice(start, stop + 1)}
		</details>,
		...elements.slice(stop + 1),
	];
}

function withNewline(value: string): string {
	return value.endsWith("\n") ? value : value + "\n";
}

function linesOf(value: string, keyer: Keyer): Line[] {
	const lines = value.split("\n");
	lines.pop();
	let cursor = 0;
	return lines.map((text) => {
		const key = keyer.keyAt(cursor);
		cursor += text.length + 1;
		return {text, key};
	});
}
