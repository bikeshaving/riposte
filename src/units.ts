export function lineHeight(within: Element): number {
	const probe = within.ownerDocument.createElement("div");
	probe.style.cssText =
		"position: absolute; visibility: hidden; height: 1lh; width: 1ch;";
	within.append(probe);
	const height = probe.getBoundingClientRect().height;
	probe.remove();
	return height > 0 ? height : 1;
}
