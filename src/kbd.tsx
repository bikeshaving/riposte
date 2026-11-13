import type {Children} from "@b9g/crank";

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
