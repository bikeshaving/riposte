/** The width, in columns, that the list, an email and a draft keep to. */
export const COLUMN = 120;

/** The same, on a screen with room for more. */
export const WIDE_COLUMN = 140;

export const WIDE = "(min-width: 150ch)";

/**
 * Padding that keeps a full-width bar's text in the column, which starts
 * right of a pane `aside` columns wide, or at the screen's left edge.
 */
export function paddingFromColumn(column: number, aside = 0): string {
	const left = aside ? `calc(${aside}ch + 1ch)` : "1ch";
	const right = `max(1ch, calc(100% - ${aside + column}ch + 1ch))`;
	return `padding-left: ${left}; padding-right: ${right};`;
}

/**
 * Keeps the text of `bars` and the whole of `blocks` in the column, at both
 * widths, against the left edge. Put it after their other rules. A block is
 * as wide as it can be up to the column: an auto margin alone would shrink
 * one in a flex column to its content.
 */
export function styleFromColumn(
	bars: string | null,
	blocks: string | null,
	aside = 0,
): string {
	const fit = (column: number) =>
		(bars ? `${bars} { ${paddingFromColumn(column, aside)} }` : "") +
		(blocks ? ` ${blocks} { max-width: ${column}ch; }` : "");
	return `
	${blocks ? `${blocks} { box-sizing: border-box; width: 100%; margin-left: 0; margin-right: auto; }` : ""}
	${fit(COLUMN)}
	@media ${WIDE} { ${fit(WIDE_COLUMN)} }
`;
}
