import type {Context, Element} from "@b9g/crank";
import type * as CrankEditable from "@b9g/crankeditable";
import type {Keyer} from "@b9g/revise/keyer.js";

import {keyName} from "./keys.ts";
import {
	type Drawn,
	type Line,
	MARKDOWN_LINES_STYLE,
	renderMarkdownLines,
} from "./markdown-lines.tsx";
import {MessageView} from "./message-view.tsx";
import {type Draft, messageHTML} from "./outgoing.ts";
import {type ParserWindow, prepare} from "./render.ts";

export const COMPOSE_STYLE = `
	.compose { display: flex; flex-direction: column; flex: 1; min-height: 0; }
	.fields { border-bottom: 1px solid #444444; }
	.field { display: flex; padding: 0 1ch; }
	.field label { width: 9ch; color: #808080; }
	.field input { flex: 1; border: none; background-color: transparent; color: inherit; }
	.field input:focus { background-color: #1c1c1c; }
	.panes { display: flex; flex: 1; min-height: 0; }
	.editor { flex: 1; overflow: auto; padding: 0 1ch; }
	.editor .text { outline: none; white-space: pre-wrap; overflow-wrap: anywhere; }
	${MARKDOWN_LINES_STYLE}
	.preview { flex: 1; overflow: auto; border-left: 1px solid #444444; padding: 0 1ch; }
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
	window: ParserWindow;
	keys: EventTarget;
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
	let showPreview = true;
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
				this.refresh(() => showPreview = !showPreview);
				break;
		}
	};

	const attachRoot = (el: HTMLElement) => {
		root = el;
	};

	const onchange = () => {
		draft.body = state.value;
		for (const listener of listeners) {
			listener();
		}
	};

	const field = (name: "to" | "cc" | "subject") => (ev: Event) => {
		draft[name] = (ev.target as HTMLInputElement).value;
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
				<div class="fields">
					<div class="field">
						<label>To:</label>
						<input value={draft.to} oninput={field("to")} />
					</div>
					<div class="field">
						<label>Cc:</label>
						<input value={draft.cc} oninput={field("cc")} />
					</div>
					<div class="field">
						<label>Subject:</label>
						<input value={draft.subject} oninput={field("subject")} />
					</div>
				</div>
				<div class="panes">
					<div class="editor">
						<Body state={state} onchange={onchange} />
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
					<span>Ctrl+S send · Esc close (keeps the draft)</span>
					<span class="spacer" />
					<span>Ctrl+P preview · Ctrl+Z undo</span>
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
			while (line && line.parentNode !== text) {
				line = line.parentNode;
			}
		}

		if (marked && marked !== line) {
			marked.classList.remove("cursor");
		}

		marked = line instanceof text.ownerDocument.defaultView!.Element
			? line as HTMLElement
			: null;
		marked?.classList.add("cursor");
	};

	const attachText = (el: HTMLElement) => {
		text = el;
		el.addEventListener("blur", markCursorLine);
	};

	this.addEventListener("statechange", () =>
		this.refresh(() => props.onchange()),
	);
	const document = globalThis.document;
	document.addEventListener("selectionchange", markCursorLine);
	this.cleanup(() =>
		document.removeEventListener("selectionchange", markCursorLine),
	);
	for (props of this) {
		this.after(markCursorLine);
		yield (
			<Editable state={props.state}>
				<div
					class="text"
					contenteditable="true"
					spellcheck="false"
					ref={attachText}
				>
					{renderMarkdownLines(
						linesOf(props.state.value, props.state.keyer),
						drawn,
					)}
				</div>
			</Editable>
		);
	}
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
