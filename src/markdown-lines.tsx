import type {Element} from "@b9g/crank";
import {Lexer, type Token, type Tokens} from "marked";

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
