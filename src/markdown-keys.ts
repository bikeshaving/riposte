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
