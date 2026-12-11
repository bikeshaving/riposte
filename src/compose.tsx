import type {Context, Element} from "@b9g/crank";
import type * as CrankEditable from "@b9g/crankeditable";
import type {Keyer} from "@b9g/revise/keyer.js";

import {Attach, ATTACH_STYLE} from "./attach.tsx";
import type {Attachment} from "./attachments.ts";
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
	type Draft,
	messageHTML,
	parseAddress,
	splitAddresses,
	splitChips,
} from "./outgoing.ts";
import {type ParserWindow, prepare} from "./render.ts";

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
			case "<C-t>":
				ev.preventDefault();
				attach();
				break;
			case "<C-b>":
				ev.preventDefault();
				addBcc();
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
						<kbd>Ctrl+S</kbd> send · <kbd>Esc</kbd>{" "}
						{props.inline
							? <>done · <kbd>Ctrl+W</kbd> switch</>
							: "close and keep"}
					</span>
					<span class="spacer" />
					<span>
						<kbd>Ctrl+P</kbd> {showPreview ? "edit" : "preview"} ·{" "}
						<kbd>Ctrl+O</kbd> quote · <kbd>Ctrl+T</kbd> attach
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
