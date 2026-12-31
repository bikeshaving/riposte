import {basename} from "node:path";

import type {Context, Element} from "@b9g/crank";

import {FRAMES, sweep, TICK} from "./activity.tsx";
import {
	actOnAttachment,
	type Attachment,
	type AttachmentAction,
	fileType,
	formatSize,
	imageAt,
	openAttachment,
	safeName,
} from "./attachments.ts";
import {type ClipboardOptions, copyOnInterrupt} from "./clipboard.ts";
import {styleFromColumn} from "./column.ts";
import {
	type Bindings,
	isTyping,
	KBD_STYLE,
	keyName,
	KeyReader,
	markKeys,
	PAGER_BINDINGS,
	showKeys,
} from "./keys.tsx";
import {
	decideLink,
	describeLink,
	findUnsubscribe,
	type LinkReport,
	listName,
	type MailtoFields,
	openExternal,
	parseMailto,
	unwrapRedirect,
} from "./links.ts";
import {
	formatDateTime,
	htmlFromText,
	isTextOnly,
	type Message,
} from "./message.ts";
import {
	findText,
	lineHeight,
	MESSAGE_VIEW_STYLE,
	MessageView,
	toggleQuote,
} from "./render.tsx";
import {markdownFromHTML} from "./tomarkdown.ts";
import {
	authVerdict,
	describeVerdict,
	RAW_TITLES,
	rawText,
	type RawView,
	type Verdict,
	verdictMark,
} from "./trust.ts";

export const PAGER_STYLE = `
	${MESSAGE_VIEW_STYLE}
	${KBD_STYLE}
	.pager { display: flex; flex-direction: column; flex: 1; min-height: 0; }
	.headers { position: sticky; top: 0; z-index: 1; padding: 0 1ch; border-bottom: 1px solid #318798; background-color: Canvas; outline: none; }
	.email:has(+ .email) { padding-bottom: 1em; border-bottom: 1px solid #444444; }
	.email:not(.active) > .headers { border-bottom-color: #444444; }
	.headers.folded { color: #8a8a8a; border-bottom: none; }
	.headers.folded .from { flex: none; max-width: 24ch; overflow: hidden; text-overflow: ellipsis; }
	.headers.folded .snippet { flex: 1; min-width: 0; margin-left: 2ch; }
	.drawer-bar.earlier { border-top: none; background-color: #262626; color: #9e9e9e; }
	.earlier .count { flex: 1; }
	.headers:focus .from { background-color: #d0d0d0; color: #000000; }
	.headers:focus-visible, .drawer-bar:focus-visible, .headers .check:focus-visible { outline: none; }
	.headers .snippet { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; color: #6c6c6c; }
	.thread.hidden { display: none; }
	.drawer-bar { display: flex; flex: none; padding: 0 1ch; border-top: 1px solid #318798; white-space: nowrap; color: #d0d0d0; cursor: pointer; outline: none; }
	.drawer-bar .mark { width: 2ch; flex: none; color: #808080; }
	.drawer-bar .draft { flex: none; margin-right: 2ch; color: #ff5f5f; }
	.drawer-bar .draft-text { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; }
	.drawer-bar .when { flex: none; margin-left: 2ch; color: #8a8a8a; }
	.drawer-bar:focus { background-color: #d0d0d0; color: #000000; }
	.drawer-bar:focus .draft { color: #af0000; }
	.drawer-bar:focus .mark, .drawer-bar:focus .when { color: #444444; }
	.headers .label { color: #808080; }
	.headers .top, .headers .people, .headers .extras { display: flex; height: 1em; white-space: nowrap; }
	.headers .subject { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; font-weight: bold; }
	.headers .date { flex: none; margin-left: auto; padding-left: 2ch; color: #8a8a8a; }
	.headers .from { flex: 0 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; }
	.headers .check { flex: none; margin: 0 0 0 1ch; padding: 0; border: none; background: none; font: inherit; }
	.headers .check::before, .headers .check::after { content: none; }
	.headers .check:focus { background-color: #d0d0d0; color: #000000; }
	.headers .check.good { color: #87d787; }
	.headers .check.bad { color: #ff5f5f; font-weight: bold; }
	.headers .check.unsure { color: #ffd75f; }
	.headers .to { flex: 0 1000 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; }
	.headers .attached { flex: none; max-width: 30ch; overflow: hidden; text-overflow: ellipsis; margin-left: auto; padding-left: 3ch; }
	.headers .list { flex: none; max-width: 30ch; overflow: hidden; text-overflow: ellipsis; margin-left: auto; padding-left: 3ch; }
	.headers .attached + .list { margin-left: 0; }
	.bone { display: inline-block; height: 1em; background-color: #303030; }
	.bones { padding: 1em 1ch; }
	.bones .bone { display: block; margin-bottom: 1em; }
	.bones .paragraph { margin-bottom: 2em; }
	.raw { margin: 0; padding: 0 1ch; white-space: pre-wrap; overflow-wrap: anywhere; color: #d0d0d0; }
	.headers .hint { color: #6c6c6c; margin-left: 1ch; }
	.headers .attachment { display: flex; padding-left: 2ch; white-space: nowrap; }
	.headers .attachment .name { min-width: 0; overflow: hidden; text-overflow: ellipsis; margin-right: 2ch; }
	.headers .attachment .type { width: 6ch; flex: none; color: #8a8a8a; }
	.headers .attachment .size { color: #8a8a8a; }
	.headers .attachment.selected { background-color: #d0d0d0; color: #000000; }
	.headers .attachment.selected .type, .headers .attachment.selected .size { color: #444444; }
	.scroller { flex: 1; overflow: auto; outline: none; }
	.dock { flex: 1 1 0; min-height: 9lh; display: flex; flex-direction: column; border-top: 1px solid #318798; }
	.version { contain: layout paint; position: relative; z-index: 0; }
	.version.hidden { display: none; }
	.pager > .status {
		display: flex;
		flex: none;
		background-color: #262626;
		color: #9e9e9e;
		padding: 0 1ch;
		white-space: nowrap;
		overflow: hidden;
	}
	.pager > .status .notice { color: #ffaf00; margin-right: 1ch; min-width: 0; overflow: hidden; text-overflow: ellipsis; }
	.link-dialog {
		position: fixed;
		z-index: 2;
		left: 2ch;
		right: 2ch;
		bottom: 2lh;
		padding: 0 1ch;
		border: 1px solid #318798;
		background-color: #1c1c1c;
		color: #9e9e9e;
		overflow-wrap: anywhere;
	}
	.link-dialog .title { color: #ffaf00; font-weight: bold; }
	.link-dialog .href { overflow: hidden; color: #ffffff; }
	.link-dialog .through { max-height: 3lh; overflow: hidden; }
	.link-dialog .warning { color: #ff5f5f; }
	.pager > .status .allowed { color: #808080; min-width: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
	.pager > .status .link { color: #808080; min-width: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
	.pager > .status .warning { color: #ff5f5f; flex: none; max-width: 70%; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; margin-right: 2ch; }
	.pager > .status .verdict { min-width: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
	.pager > .status .verdict.good { color: #87d787; }
	.pager > .status .verdict.bad { color: #ff5f5f; }
	.pager > .status .verdict.unsure { color: #ffd75f; }
	.pager > .status .spacer { flex: 1; }
	.pager > .status .pending { color: #ffd700; margin-right: 2ch; }
	.pager > .status .find { flex: 1; display: flex; color: #ffffff; }
	.pager > .status .find input { flex: 1; border: none; background-color: transparent; color: inherit; }
	.pager > .status .found { color: #ffffff; margin-right: 2ch; }
	${styleFromColumn(".drawer-bar, .pager > .status", ".scroller > *")}
`;

export interface ThreadEmailView {
	key: string;
	from: string;
	date: Date | null;
	snippet: string;
	open: boolean;
	message?: Message;
	mail?: Document;
	plainMail?: () => Document | null;
	plain: boolean;
	active: boolean;
}

// The commands the pager runs itself; every other one goes to the app.
const OWN_COMMANDS = new Set([
	"down",
	"up",
	"half-down",
	"half-up",
	"page-down",
	"page-up",
	"top",
	"bottom",
	"toggle-plain",
	"raw-headers",
	"raw-route",
	"raw-mime",
	"raw-source",
	"checks",
	"attachments",
	"find",
]);

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

function age(date: Date, now: Date): string {
	const ms = now.getTime() - date.getTime();
	return ms < 0 || ms >= 30 * DAY
		? ""
		: ms < MINUTE
		? "now"
		: ms < HOUR
		? `${Math.floor(ms / MINUTE)}m`
		: ms < DAY ? `${Math.floor(ms / HOUR)}h` : `${Math.floor(ms / DAY)}d`;
}

export function formatDate(date: string | Date, now = new Date()): string {
	const parsed = new Date(date);
	if (Number.isNaN(parsed.getTime())) {
		return String(date);
	}

	const written = formatDateTime(parsed, {
		year: parsed.getFullYear() !== now.getFullYear(),
	});
	const ago = age(parsed, now);
	return ago ? `${written} (${ago})` : written;
}

const ADDRESS = /(?:"[^"]*"|[^,<"])*(?:<[^>]*>)?/g;

function addressesIn(list: string): string[] {
	return (list.match(ADDRESS) ?? []).map((part) => part.trim()).filter(Boolean);
}

export function namesOnly(list: string): string {
	return addressesIn(list).map((part) => {
		const name = part.replace(/<[^>]*>/, "").trim().replace(/^"|"$/g, "");
		return name || part.replace(/^<|>$/g, "");
	}).join(", ");
}

export interface SkeletonProps {
	subject: string;
	from: string;
	date: Date | null;
	emails: Array<Pick<ThreadEmailView, "key" | "from" | "date">>;
	activity?: Element;
}

const BONES = [[92, 97, 88, 58], [95, 84, 36]];
const BONE = [48, 48, 48];
const SHINE = [108, 108, 108];
const BAND = 0.25;
const STAGGER = 0.08;
const SWEEP = 1400;
const SHIMMER_TICK = 50;

function shimmer(width: number, phase: number, row: number): string {
	const center = phase * (1 + 2 * BAND + STAGGER * 8) - BAND - row * STAGGER;
	return `width: ${width}%; background-image: ${
		sweep(BONE, SHINE, BAND, center, width / 100)
	}`;
}

export function *Skeleton(
	this: Context<SkeletonProps>,
	props: SkeletonProps,
): Generator<Element> {
	const started = Date.now();
	const timer = setInterval(() => this.refresh(), SHIMMER_TICK);
	this.cleanup(() => clearInterval(timer));
	for (props of this) {
		const elapsed = Date.now() - started;
		const phase = (elapsed % SWEEP) / SWEEP;
		const spinner = FRAMES[Math.floor(elapsed / TICK) % FRAMES.length];
		const bones = (row: number) => (
			<div class="bones">
				{BONES.map((lines, p) => (
					<div class="paragraph">
						{lines.map((width, i) => (
							<span
								class="bone"
								style={shimmer(width, phase, row + p * 4 + i)}
							/>
						))}
					</div>
				))}
			</div>
		);
		yield (
			<div class="pager skeleton">
				<div class="scroller">
					<div class="thread">
						{(props.emails.length > 1
							? props.emails
							: [{key: "only", from: props.from, date: props.date}])
							.map((email, i, all) => (
								<div
									key={email.key}
									class={i === all.length - 1 ? "email active" : "email"}
								>
									<div class="headers">
										<div class="people">
											<span class="from">{email.from}</span>
											{email.date && (
												<span class="date">{formatDate(email.date)}</span>
											)}
										</div>
										<div class="extras">
											<span class="to">
												<span class="label">to </span>
												<span class="bone" style={shimmer(30, phase, 0)} />
											</span>
										</div>
										<div class="top">
											<span class="subject">{props.subject}</span>
										</div>
									</div>
									{bones(i + 1)}
								</div>
							))}
					</div>
				</div>
				<div class="status">
					<span class="notice">
						<span class="spinner">{spinner}</span> Opening…
					</span>
					<span class="spacer" />
					{props.activity}
				</div>
			</div>
		);
	}
}

export function revealIn(scroller: HTMLElement, element: HTMLElement): void {
	if (!element.isConnected) {
		return;
	}

	scroller.scrollBy(
		0,
		element.getBoundingClientRect().top - scroller.getBoundingClientRect().top,
	);
}

export interface PagerProps {
	emails?: ThreadEmailView[];
	reveal?: number;
	onactivate?(index: number): unknown;
	message: Message;
	mail: Document;
	plainMail?: () => Document | null;
	plain?: boolean;
	ontoggleplain?(): unknown;
	trusted?: string[] | null;
	blocked: number;
	allowed?: string;
	bindings?: Bindings;
	keys: EventTarget;
	clipboard?: Partial<ClipboardOptions>;
	draft?: {text: string; when: Date | null} | null;
	composer?: Element | null;
	notice?: string;
	activity?: Element;
	onopendraft?(): unknown;
	onquit(): unknown;
	oncommand?(name: string): unknown;
	onopen?(url: URL): unknown;
	onmailto?(fields: MailtoFields): unknown;
	onattachment?(
		attachment: Attachment,
		action: AttachmentAction,
	): Promise<string>;
}

const SMALLEST_DOCK = 9;
const SMALLEST_READER = 6;
let dockLines = null as number | null;

export function *Pager(
	this: Context<PagerProps>,
	props: PagerProps,
): Generator<Element> {
	const reader = new KeyReader(props.bindings ?? PAGER_BINDINGS);
	let scroller: HTMLElement | null = null;
	let line = 0;
	const ondockdown = (ev: Event) => {
		const mouse = ev as MouseEvent;
		const dock = ev.currentTarget as HTMLElement;
		line ||= lineHeight(dock);
		if (
			mouse.button !== 0 ||
			mouse.clientY >= dock.getBoundingClientRect().top + line
		) {
			return;
		}

		ev.preventDefault();
		const document = dock.ownerDocument;
		const pager = dock.closest<HTMLElement>(".pager")!;
		const onmove = (move: Event) => {
			const {top, bottom} = pager.getBoundingClientRect();
			const most = Math.floor((bottom - top) / line) - SMALLEST_READER;
			const wanted = Math.round((bottom - (move as MouseEvent).clientY) / line);
			const lines = Math.max(SMALLEST_DOCK, Math.min(most, wanted));
			if (lines !== dockLines) {
				this.refresh(() => dockLines = lines);
			}
		};
		const onup = () => {
			document.removeEventListener("mousemove", onmove, true);
			document.removeEventListener("mouseup", onup, true);
		};
		document.addEventListener("mousemove", onmove, true);
		document.addEventListener("mouseup", onup, true);
	};
	let host = null as Window | null;
	const onresize = () => line = 0;
	let position = "";
	let focusedLink = "";
	let focusedImage = null as HTMLImageElement | null;
	let focusedReport = null as LinkReport | null;
	let pending = null as URL | null;
	let pendingReport = null as LinkReport | null;
	let notice = "";
	// Without ontoggleplain the pager keeps its own, starting where asked.
	let localPlain = !!props.plain;
	let showPlain = false;
	let madePlain: Document | null = null;
	let madeFor: Message | null = null;
	let finding = false;
	let needle = "";
	let matches: Range[] = [];
	let current = -1;
	let attaching = false;
	let raw = null as RawView | null;
	const verdicts = new WeakMap<Message, Verdict | null>();
	let checking = false;
	const verdictFor = (message: Message) => {
		if (!verdicts.has(message)) {
			verdicts.set(
				message,
				authVerdict(message.headers ?? [], props.trusted ?? null, message.from),
			);
		}

		return verdicts.get(message) ?? null;
	};
	const shownVerdict = () => verdictFor(props.message);

	const threaded = () => !!props.emails && props.emails.length > 1;

	const listToLeave = (message: Message) => {
		const headers = message.headers ?? [];
		return findUnsubscribe(headers) ? listName(headers, message.from) : "";
	};
	let attachment = 0;

	const attachments = () => props.message.attachments ?? [];
	const attachedSummary = (files: Attachment[]) =>
		files.length === 1
			? `${safeName(files[0])} ${formatSize(files[0].size)}`
			: `${files.length} attachments`;
	const attachmentClass = (i: number) =>
		i === attachment ? "attachment selected" : "attachment";

	const actOn = (action: AttachmentAction) => {
		const chosen = attachments()[attachment];
		if (!chosen) {
			return;
		}

		notice = action === "open"
			? `Opening ${safeName(chosen)}…`
			: `Saving ${safeName(chosen)}…`;
		const act =
			props.onattachment ??
			((each: Attachment, what: AttachmentAction) =>
				actOnAttachment(each, what, props.onopen));
		act(chosen, action).then(
			(text) => this.refresh(() => notice = text),
			(error: unknown) => this.refresh(() => {
				notice = error instanceof Error ? error.message : String(error);
			}),
		);
	};

	const attachKey = (key: string): boolean => {
		const count = attachments().length;
		switch (key) {
			case "j":
			case "<Down>":
				attachment = Math.min(count - 1, attachment + 1);
				break;
			case "k":
			case "<Up>":
				attachment = Math.max(0, attachment - 1);
				break;
			case "o":
			case "l":
			case "<CR>":
				actOn("open");
				break;
			case "s":
				actOn("save");
				break;
			case "<Esc>":
			case "A":
			case "h":
			case "q":
			case "<Left>":
				attaching = false;
				break;
			default:
				return false;
		}

		return true;
	};

	const plainVersion = () => {
		if (madeFor !== props.message) {
			madeFor = props.message;
			madePlain = null;
		}

		return props.plainMail?.() ?? madePlain;
	};

	const makePlain = (): Document | null => {
		const {message} = props;
		const shown =
			scroller && scroller.querySelector(".email.active .version mail-view");
		const root = shown && shown.shadowRoot;
		const body = root && root.querySelector<HTMLElement>("mail-body");
		if (!body || isTextOnly(message)) {
			return null;
		}

		const text = markdownFromHTML(body);
		if (!text) {
			return null;
		}

		madeFor = message;
		madePlain = new (body.ownerDocument.defaultView as unknown as {
			DOMParser: typeof DOMParser;
		}).DOMParser().parseFromString(htmlFromText(text), "text/html");
		return madePlain;
	};

	const plainNotice = () => {
		const plain = props.plainMail ? props.plainMail() : null;
		return plain && !plain.body.hasAttribute("data-riposte-made")
			? "Plain text"
			: "Plain text, made from the HTML";
	};

	const view = () => {
		const mail =
			scroller &&
			scroller.querySelector(".email.active .version:not(.hidden) mail-view");
		return mail && mail.shadowRoot;
	};

	const unselect = () => {
		const selection = scroller && scroller.ownerDocument.getSelection();
		if (selection) {
			selection.removeAllRanges();
		}
	};

	const show = (index: number) => {
		const range = matches[index];
		current = index;
		if (!range || !scroller) {
			return;
		}

		const selection = scroller.ownerDocument.getSelection();
		selection?.setBaseAndExtent(
			range.startContainer,
			range.startOffset,
			range.endContainer,
			range.endOffset,
		);
		const rect = range.getBoundingClientRect();
		const box = scroller.getBoundingClientRect();
		if (rect.top < box.top || rect.bottom > box.bottom) {
			scroller.scrollBy(
				0,
				rect.top - box.top - Math.floor((box.height - rect.height) / 3),
			);
		}
	};

	const search = (value: string) => {
		needle = value;
		const root = view();
		matches = root ? findText(root, value) : [];
		if (!matches.length) {
			current = -1;
			unselect();
			return;
		}

		const top = scroller ? scroller.getBoundingClientRect().top : 0;
		const below = matches.findIndex(
			(range) => range.getBoundingClientRect().top >= top,
		);
		show(below === -1 ? 0 : below);
	};

	const stopFinding = () => {
		finding = false;
		needle = "";
		matches = [];
		current = -1;
		unselect();
	};

	const step = (by: number) => {
		if (matches.length) {
			show((current + by + matches.length) % matches.length);
		}
	};

	const onfindkeydown = (ev: Event) => {
		const key = keyName(ev as KeyboardEvent);
		const input = ev.target as HTMLInputElement;
		if (key === "<CR>") {
			ev.preventDefault();
			this.refresh(() => {
				finding = false;
				if (!matches.length) {
					notice = needle ? `Not found: ${needle}` : "";
					needle = "";
				}
			});
		} else if (key === "<Esc>" || (key === "<BS>" && !input.value)) {
			ev.preventDefault();
			this.refresh(stopFinding);
		}
	};

	const onfindinput = (ev: Event) => {
		const value = (ev.target as HTMLInputElement).value;
		this.refresh(() => search(value));
	};

	const browse = (key: string) => {
		if (finding || !needle) {
			return false;
		}

		if (key === "n") {
			this.refresh(() => step(1));
		} else if (key === "N") {
			this.refresh(() => step(-1));
		} else if (key === "<Esc>") {
			this.refresh(stopFinding);
		} else {
			return false;
		}

		return true;
	};

	const openImage = (image: HTMLImageElement) => {
		const src = image.getAttribute("src");
		if (!src) {
			notice = "That image isn't shown. i shows the email's images.";
			return;
		}

		notice = "Opening the image…";
		imageAt(src, props.message.inline ?? [], image.getAttribute("alt") ?? "")
			.then((found) => openAttachment(found, props.onopen))
			.then(
				(path) => this.refresh(() => notice = `Opened ${basename(path)}.`),
				(error: unknown) => this.refresh(() => {
					notice = error instanceof Error ? error.message : String(error);
				}),
			);
	};

	const onclick = (ev: Event) => {
		const fold = ev.composedPath().find((node) =>
			(node as HTMLElement).hasAttribute?.("data-riposte-fold")) as
				HTMLElement | undefined;
		if (fold) {
			ev.preventDefault();
			this.refresh(() => toggleQuote(fold));
			return;
		}

		const link = linkIn(ev);
		const href = link && link.getAttribute("href");
		if (!href) {
			const image = imageIn(ev);
			if (image) {
				ev.preventDefault();
				this.refresh(() => openImage(image));
			}

			return;
		}

		ev.preventDefault();
		const decision = decideLink(href);
		this.refresh(() => {
			pending = null;
			notice = "";
			if (decision.action === "refuse") {
				notice = decision.reason;
			} else if (decision.action === "mailto") {
				if (props.onmailto) {
					props.onmailto(parseMailto(decision.url));
				} else {
					notice = "Open a mailbox with riposte to write mail";
				}
			} else {
				pending = decision.url;
				pendingReport = describeLink(href, link.textContent ?? "");
			}
		});
	};

	const answer = (key: string) => {
		const url = pending;
		if (!url) {
			return false;
		}

		if (key === "y" || key === "<CR>") {
			this.refresh(() => {
				pending = null;
				notice = `Opened ${url.host}`;
			});
			(props.onopen ?? openExternal)(url);
			return true;
		}

		if (key === "n" || key === "<Esc>") {
			this.refresh(() => pending = null);
			return true;
		}

		return false;
	};

	const run = (name: string, count: number | null) => {
		// Reply, archive and the rest are the app's, and don't wait for the
		// email to be drawn.
		if (!OWN_COMMANDS.has(name)) {
			props.oncommand?.(name);
			return;
		}

		if (!scroller) {
			return;
		}

		line ||= lineHeight(scroller);
		const rows = Math.max(1, Math.floor(scroller.clientHeight / line));
		const half = Math.max(1, Math.floor(rows / 2));
		const page = Math.max(1, rows - 1);
		const n = count ?? 1;
		switch (name) {
			case "down":
				scroller.scrollBy(0, n * line);
				break;
			case "up":
				scroller.scrollBy(0, -n * line);
				break;
			case "half-down":
				scroller.scrollBy(0, n * half * line);
				break;
			case "half-up":
				scroller.scrollBy(0, -n * half * line);
				break;
			case "page-down":
				scroller.scrollBy(0, n * page * line);
				break;
			case "page-up":
				scroller.scrollBy(0, -n * page * line);
				break;
			case "top":
				scroller.scrollTo(0, count === null ? 0 : (count - 1) * line);
				break;
			case "toggle-plain":
				if (!plainVersion() && !makePlain()) {
					notice = "This message has no other version.";
				} else if (props.ontoggleplain) {
					notice = props.plain ? "HTML" : plainNotice();
					props.ontoggleplain();
				} else {
					localPlain = !localPlain;
					notice = localPlain ? plainNotice() : "HTML";
				}

				break;
			case "raw-headers":
			case "raw-route":
			case "raw-mime":
			case "raw-source": {
				const next = name.slice(4) as RawView;
				raw = raw === next ? null : next;
				notice = raw
					? `${RAW_TITLES[raw]} · ${markKeys("`Esc` back to the message")}`
					: "";
				scroller.scrollTo(0, 0);
				break;
			}

			case "checks":
				if (shownVerdict()) {
					checking = true;
				} else {
					notice = "Your provider didn't check this email's sender.";
				}

				break;
			case "attachments":
				if (attachments().length) {
					attaching = true;
					notice = "";
				} else {
					notice = "No attachments.";
				}

				break;
			case "find":
				finding = true;
				needle = "";
				matches = [];
				current = -1;
				break;
			case "bottom":
				scroller.scrollTo(
					0,
					count === null ? scroller.scrollHeight : (count - 1) * line,
				);
				break;
		}
	};

	const onkeydown = (ev: Event) => {
		const target = ev.target as HTMLElement | null;
		if (
			ev.defaultPrevented ||
			isTyping(ev) ||
			(target && target.closest(".compose"))
		) {
			return;
		}

		const key = keyName(ev as KeyboardEvent);
		if (attaching) {
			ev.preventDefault();
			this.refresh(() => {
				notice = "";
				attachKey(key);
			});
			return;
		}

		if (answer(key) || browse(key)) {
			ev.preventDefault();
			return;
		}

		if (key === "<CR>" && focusedLink) {
			return;
		}

		if ((key === "<CR>" || key === "o") && focusedImage) {
			ev.preventDefault();
			const image = focusedImage;
			this.refresh(() => openImage(image));
			return;
		}

		if (notice || checking) {
			this.refresh(() => {
				notice = "";
				checking = false;
			});
		}

		const command = reader.feed(key);
		if (command || reader.buffer) {
			ev.preventDefault();
		}

		if (command?.name === "quit") {
			if (raw) {
				this.refresh(() => {
					raw = null;
					notice = "";
				});
				return;
			}

			props.onquit();
			return;
		}

		this.refresh(() => command && run(command.name, command.count));
	};

	const onscroll = () => this.refresh(() => {
		if (!scroller || !threaded() || finding) {
			return;
		}

		const box = scroller.getBoundingClientRect();
		const top = box.top + 1;
		const active = scroller.querySelector(".email.active");
		if (
			active &&
			scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 1 &&
			active.getBoundingClientRect().top >= box.top
		) {
			return;
		}

		const emails = [...scroller.querySelectorAll(".email")];
		let index = 0;
		emails.forEach((email, i) => {
			if (email.getBoundingClientRect().top <= top) {
				index = i;
			}
		});
		if (!emails[index].classList.contains("active")) {
			props.onactivate?.(index);
		}
	});
	let revealing = null as HTMLElement | null;
	let revealedAt = 0;
	let tail = null as HTMLElement | null;
	const fitTail = () => {
		const last = tail && tail.previousElementSibling as HTMLElement | null;
		if (!scroller || !tail || !last || !tail.isConnected) {
			return;
		}

		// The space below lets the last email scroll to the top. A thread
		// that fits on the screen needs none, so it shows whole, from its
		// first email.
		const bar = scroller.parentElement?.querySelector<HTMLElement>(".earlier");
		const room = scroller.clientHeight + (bar ? bar.offsetHeight : 0);
		const thread = tail.offsetTop - (tail.parentElement?.offsetTop ?? 0);
		const height = `${
			thread <= room ? 0 : Math.max(0, scroller.clientHeight - last.offsetHeight)
		}px`;
		if (tail.style.height !== height) {
			tail.style.height = height;
		}
	};
	const reveal = (email: HTMLElement) => {
		if (scroller) {
			fitTail();
			revealIn(scroller, email);
		}
	};

	const onfocuschange = () => {
		if (this.isUnmounted) {
			return;
		}

		const focused = scroller && scroller.ownerDocument.activeElement;
		const email = focused && focused.closest(".email");
		const drafted = !!email && email.classList.contains("draft-entry");
		if (
			email && !drafted && threaded() && !email.classList.contains("active")
		) {
			const index = [...scroller!.querySelectorAll(".email:not(.draft-entry)")]
				.indexOf(email);
			props.onactivate?.(index);
		}

		if (email && focused.classList.contains("headers")) {
			revealing = email as HTMLElement;
			revealedAt = Date.now();
			reveal(revealing);
		}

		const host = focused && focused.localName === "mail-view" ? focused : null;
		const active = host && host.shadowRoot && host.shadowRoot.activeElement;
		const link = active && active.closest("a[href]");
		const next = link ? link.getAttribute("href") ?? "" : "";
		const image = active && active.localName === "img"
			? active as HTMLImageElement
			: link && link.querySelector<HTMLImageElement>("img[src]");
		if (image !== focusedImage) {
			this.refresh(() => focusedImage = image);
		}

		if (next !== focusedLink) {
			this.refresh(() => {
				focusedLink = next;
				focusedReport = link
					? describeLink(next, link.textContent ?? "")
					: null;
			});
		}
	};

	const onfocusout = () => setTimeout(onfocuschange);

	const attachScroller = (el: HTMLElement) => {
		scroller = el;
		host = el.ownerDocument.defaultView;
		host?.addEventListener("resize", onresize);
		el.addEventListener("click", onclick);
		el.addEventListener("focusin", onfocuschange);
		el.addEventListener("focusout", onfocusout);
	};

	// How many emails of the thread start above the screen.
	let above = 0;
	const updateAbove = () => {
		const top = scroller && scroller.getBoundingClientRect().top;
		above = scroller
			? [...scroller.querySelectorAll(".thread > .email")]
				.filter((email) => email.getBoundingClientRect().top < top! - 0.5)
				.length
			: 0;
	};
	const updatePosition = () => {
		updateAbove();
		if (!scroller) {
			return;
		}

		const max = scroller.scrollHeight - scroller.clientHeight;
		if (max <= 0) {
			position = "All";
		} else if (scroller.scrollTop <= 0) {
			position = "Top";
		} else if (scroller.scrollTop >= max) {
			position = "Bot";
		} else {
			position = `${Math.round((scroller.scrollTop / max) * 100)}%`;
		}
	};

	const watched = new WeakSet<ShadowRoot>();
	const onmount = () => {
		for (const host of scroller ? scroller.querySelectorAll("mail-view") : []) {
			const root = host.shadowRoot;
			if (root && !watched.has(root)) {
				watched.add(root);
				root.addEventListener("focusin", onfocuschange);
				root.addEventListener("focusout", onfocusout);
			}
		}

		if (props.plain && !plainVersion()) {
			this.refresh(() => makePlain());
		}

		fitTail();

		if (revealing && Date.now() - revealedAt < 1000) {
			const email = revealing;
			void Promise.resolve().then(() => reveal(email));
		}

		void Promise.resolve().then(() => this.refresh(updatePosition));
	};

	const {keys} = props;
	keys.addEventListener("keydown", onkeydown);
	const owner = (keys as Document).defaultView;
	const stopCopying = props.clipboard && owner
		? copyOnInterrupt(
			owner,
			(copying) => {
				copying.then(
					() => this.refresh(() => notice = "Copied."),
					(error: unknown) =>
						this.refresh(() => notice = `Couldn't copy: ${String(error)}`),
				);
			},
			props.clipboard,
		)
		: () => {};
	this.cleanup(() => {
		stopCopying();
		keys.removeEventListener("keydown", onkeydown);
		host?.removeEventListener("resize", onresize);
	});

	const versions =
		(mail: Document, plainMail: Document | null, plain: boolean) => (
			<>
				<div class={plain && plainMail ? "version hidden" : "version"}>
					<MessageView mail={mail} onmount={onmount} />
				</div>
				{plain && plainMail && (
					<div class="version">
						<MessageView mail={plainMail} onmount={onmount} />
					</div>
				)}
			</>
		);

	const activeEmail = () =>
		scroller && scroller.querySelector<HTMLElement>(".email.active");
	const revealActive = () => {
		const email = activeEmail();
		if (scroller && email && threaded()) {
			revealing = email;
			revealedAt = Date.now();
			reveal(email);
		} else {
			scroller?.scrollTo(0, 0);
		}
	};

	let revealed = -1;
	let plainFor = null as Message | null;
	for (props of this) {
		const {message, blocked} = props;
		const wanted = props.ontoggleplain ? !!props.plain : localPlain;
		const plainMail = wanted ? plainVersion() : null;
		if (plainFor !== message) {
			plainFor = message;
			showPlain = !!plainMail && wanted;
		} else if (wanted !== showPlain && (!wanted || !!plainMail)) {
			showPlain = wanted;
			stopFinding();
			this.after(revealActive);
		}

		if ((props.reveal ?? 0) !== revealed) {
			revealed = props.reveal ?? 0;
			stopFinding();
			this.after(revealActive);
		}

		this.after(() => {
			fitTail();
			const was = position;
			const wasAbove = above;
			updatePosition();
			if (position !== was || above !== wasAbove) {
				this.refresh(() => undefined);
			}
		});
		if (finding) {
			this.after(() => {
				const input =
					scroller &&
					scroller.parentElement &&
					scroller.parentElement.querySelector<HTMLElement>(".find input");
				input?.focus();
			});
		}

		const head = (shown: Message, index: number, active: boolean) => {
			const several =
				addressesIn(shown.to).length + addressesIn(shown.cc).length > 1;
			const verdict = verdictFor(shown);
			const files = shown.attachments ?? [];
			const list = listToLeave(shown);
			return (
				<div class="headers" tabindex={threaded() ? "0" : undefined}>
					<div class="people">
						<span class="from">{shown.from}</span>
						{verdict && (
							<button
								type="button"
								class={`check ${verdict.level}`}
								onclick={() => {
									if (!active) {
										props.onactivate?.(index);
									}

									this.refresh(() => checking = active ? !checking : true);
								}}
							>
								{verdictMark(verdict)}
							</button>
						)}
						{shown.date && (
							<span class="date">{formatDate(shown.date)}</span>
						)}
					</div>
					<div class="extras">
						<span class="to">
							{shown.to && <span class="label">to </span>}
							{several ? namesOnly(shown.to) : shown.to}
							{shown.cc && <span class="label"> cc </span>}
							{several ? namesOnly(shown.cc) : shown.cc}
							{shown.bcc && <span class="label"> bcc </span>}
							{shown.bcc && (several ? namesOnly(shown.bcc) : shown.bcc)}
						</span>
						{files.length > 0 && !(active && attaching) && (
							<span class="attached">
								{attachedSummary(files)}
								{active && <kbd class="hint">A</kbd>}
							</span>
						)}
						{list && (
							<span class="list">
								<span class="label">List: </span>
								{list}
								{active && <kbd class="hint">X</kbd>}
							</span>
						)}
					</div>
					<div class="top">
						<span class="subject">{shown.subject}</span>
					</div>
					{active && attaching && files.map((each, i) => (
						<div class={attachmentClass(i)}>
							<span class="name">{safeName(each)}</span>
							<span class="type">{fileType(each)}</span>
							<span class="size">{formatSize(each.size)}</span>
						</div>
					))}
				</div>
			);
		};
		const folded = (email: ThreadEmailView, open: boolean) => (
			<div class="headers folded" tabindex="0">
				<div class="people">
					<span class="from">{namesOnly(email.from)}</span>
					{!open && <span class="snippet">{email.snippet}</span>}
					{email.date && (
						<span class="date">{formatDate(email.date)}</span>
					)}
				</div>
			</div>
		);
		const earlier = threaded() && !raw ? above : 0;

		const quiet = !finding && !needle && !pending && !notice;
		const idle = quiet && !attaching;
		const calm = quiet && !focusedLink && !checking && !showPlain;

		yield (
			<div class="pager">
				{earlier > 0 && (
					<div
						class="drawer-bar earlier"
						onclick={() => props.oncommand?.("previous-message")}
					>
						<span class="mark">▴</span>
						<span class="count">
							{`${earlier} earlier ${earlier === 1 ? "email" : "emails"}`}
						</span>
						<span class="when">K</span>
					</div>
				)}
				<div
					class="scroller"
					tabindex="-1"
					ref={attachScroller}
					onscroll={onscroll}
				>
					{raw && head(message, 0, true)}
					{raw && (
						<pre class="raw">
							{rawText(raw, message.headers ?? [], message.source)}
						</pre>
					)}
					<div class={raw ? "thread hidden" : "thread"}>
						{threaded()
							? props.emails!.map((email, i) => (
								<div
									key={email.key}
									class={["email", email.active && "active", email.open && "open"]
										.filter(Boolean).join(" ")}
								>
									{email.active
										? head(message, i, true)
										: email.message
										? head(email.message, i, false)
										: folded(email, email.open)}
									{email.open &&
										(email.active
											? versions(props.mail, plainMail, showPlain)
											: versions(
												email.mail!,
												email.plain ? email.plainMail?.() ?? null : null,
												email.plain && !!email.plainMail?.(),
											))}
								</div>
							))
								.concat(
									<div class="tail" ref={(el: HTMLElement) => tail = el} />,
								)
							: (
								<div class="email active open">
									{head(message, 0, true)}
									{versions(props.mail, plainMail, showPlain)}
								</div>
							)}
					</div>
				</div>
				{pending && (() => {
					const destination = unwrapRedirect(pending);
					const box = scroller as HTMLElement | null;
					const rows = box
						? Math.floor(
							box.ownerDocument.documentElement.clientHeight / lineHeight(box),
						)
						: 0;
					return (
						<div class="link-dialog">
							<div class="title">Open this link?</div>
							<div
								class="href"
								style={`max-height: ${Math.max(2, rows - 14)}lh`}
							>
								{(destination ?? pending).href}
							</div>
							{destination && (
								<div class="through">
									{`It goes through ${pending.host}: ${pending.href}`}
								</div>
							)}
							{pendingReport?.warnings.map((warning) => (
								<div class="warning">{`⚠ ${warning}`}</div>
							))}
							<div>
								<kbd>y</kbd> open · <kbd>n</kbd> cancel
							</div>
						</div>
					);
				})()}
				<div class="status">
					{finding && (
						<span class="find">
							<span>/</span>
							<input
								value={needle}
								onkeydown={onfindkeydown}
								oninput={onfindinput}
							/>
						</span>
					)}
					{!finding && needle && (
						<span class="found">
							{`/${needle}  ${current + 1}/${matches.length}`}
						</span>
					)}
					{!finding && !pending && (notice || props.notice) && (
						<span class="notice">{showKeys(notice || props.notice || "")}</span>
					)}
					{attaching && !notice && (
						<span>
							<kbd>j</kbd> <kbd>k</kbd> choose · <kbd>o</kbd> open · <kbd>s</kbd>{" "}
							save to Downloads · <kbd>Esc</kbd> back
						</span>
					)}
					{idle &&
						focusedLink &&
						focusedReport &&
						focusedReport.warnings.length > 0 &&
						(
							<span class="warning">
								{`⚠ ${focusedReport.warnings.join(" · ")}`}
							</span>
						)}
					{idle && focusedImage && !focusedLink && (
						<span class="link">
							{focusedImage.getAttribute("alt") ||
									"An image"} · <kbd>Enter</kbd> opens it
						</span>
					)}
					{idle && focusedLink && (
						<span class="link">
							{focusedReport ? focusedReport.shown : focusedLink}
							{focusedImage && <>{" · "}<kbd>o</kbd> opens the picture</>}
						</span>
					)}
					{idle && checking && shownVerdict() && (
						<span class={`verdict ${shownVerdict()!.level}`}>
							{describeVerdict(shownVerdict()!, message.from)}
						</span>
					)}
					{calm && blocked > 0 && (
						<span class="notice">
							{`${blocked} ${blocked === 1 ? "image" : "images"} blocked · `}
							<kbd>i</kbd> shows them
						</span>
					)}
					{calm && !blocked && props.allowed && (
						<span class="allowed">
							{`Images on because you allowed ${props.allowed} · `}
							<kbd>I</kbd> turns that off
						</span>
					)}
					<span class="spacer" />
					{props.activity}
					{reader.buffer && (<span class="pending">{reader.buffer}</span>)}
					<span class="position">{position}</span>
				</div>
				{props.composer && (
					<div
						class="dock"
						style={dockLines === null
							? ""
							: `flex: none; height: ${dockLines}lh`}
						onmousedown={ondockdown}
					>
						{props.composer}
					</div>
				)}
				{!props.composer && props.draft && (
					<div
						class="drawer-bar draft-entry"
						tabindex="0"
						onclick={() => props.onopendraft?.()}
						onkeydown={(ev: Event) => {
							const key = keyName(ev as KeyboardEvent);
							if (key === "<CR>" || key === "o") {
								ev.preventDefault();
								props.onopendraft?.();
							}
						}}
					>
						<span class="mark">▴</span>
						<span class="draft">Draft</span>
						<span class="draft-text">
							{props.draft.text.split("\n")[0] || "Nothing written yet."}
						</span>
						<span class="when">
							{props.draft.when
								? formatDateTime(props.draft.when, {
									weekday: false,
									year: false,
								})
								: ""}
						</span>
					</div>
				)}
			</div>
		);
	}
}

function imageIn(ev: Event): HTMLImageElement | null {
	const node = ev.composedPath()[0] as HTMLElement | undefined;
	return node && node.localName === "img" ? node as HTMLImageElement : null;
}

function linkIn(ev: Event): HTMLAnchorElement | null {
	for (const node of ev.composedPath()) {
		if ((node as HTMLElement).localName === "a") {
			return node as HTMLAnchorElement;
		}
	}

	return null;
}
