import type {Context, Element} from "@b9g/crank";

export const ACTIVITY_STYLE = `
	.titlebar .activity { margin-left: auto; padding-left: 2ch; color: #d7d7af; white-space: nowrap; }
	.titlebar .activity + .mode, .titlebar .activity + .count { margin-left: 0; }
`;

export const FRAMES = "⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏";
export const TICK = 100;

export interface ActivityProps {
	label: string;
}

export function *Activity(this: Context<
	ActivityProps
>, {label}: ActivityProps): Generator<
	Element | null
> {
	let frame = 0;
	let timer: ReturnType<typeof setInterval> | undefined;
	const stop = () => {
		clearInterval(timer);
		timer = undefined;
	};
	this.cleanup(() => clearInterval(timer));
	for ({label} of this) {
		if (!label) {
			stop();
			frame = 0;
			yield null;
			continue;
		}

		timer ??= setInterval(() =>
			this.refresh(() => frame = (frame + 1) % FRAMES.length), TICK);
		yield (<span class="activity">{`${FRAMES[frame]} ${label}`}</span>);
	}
}
