/** The width, in columns, that the list, an email and a draft keep to. */
export const COLUMN = 120;

/** The same, on a screen with room for more. */
export const WIDE_COLUMN = 140;

export const WIDE = "(min-width: 150ch)";

/**
 * Padding that keeps a full-width bar's text in the column, centered on the
 * part of the screen right of a pane `aside` columns wide.
 */
export function paddingFromColumn(column: number, aside = 0): string {
	const gutter = `max(1ch, calc((100% - ${aside + column}ch) / 2 + 1ch))`;
	const left = aside ? `calc(${aside}ch + ${gutter})` : gutter;
	return `padding-left: ${left}; padding-right: ${gutter};`;
}

/**
 * Keeps the text of `bars` and the whole of `blocks` in the column, at both
 * widths. Put it after their other rules. A block is as wide as it can be up
 * to the column: auto margins alone would shrink one in a flex column to its
 * content.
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
	${blocks ? `${blocks} { box-sizing: border-box; width: 100%; margin-inline: auto; }` : ""}
	${fit(COLUMN)}
	@media ${WIDE} { ${fit(WIDE_COLUMN)} }
`;
}
