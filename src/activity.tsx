import type {Children, Context, Element} from "@b9g/crank";

export const ACTIVITY_STYLE = `
	.activity { flex: none; margin-right: 2ch; color: #d7d7af; white-space: nowrap; }
	.activity .bar { display: inline-block; width: 8ch; margin-left: 1ch; background-color: #444444; color: #ffd75f; white-space: pre; }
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

const BAR = 8;
const EIGHTHS = " ▏▎▍▌▋▊▉";

export function drain(left: number, total: number): string {
	const eighths = total > 0
		? Math.round(Math.min(1, Math.max(0, left / total)) * BAR * 8)
		: 0;
	return "█".repeat(Math.floor(eighths / 8)) +
		(eighths % 8 ? EIGHTHS[eighths % 8] : "");
}

export interface CountdownProps {
	label: string;
	until: number;
	total: number;
}

export function *Countdown(this: Context<CountdownProps>, {
	label,
	until,
	total,
}: CountdownProps): Generator<Element> {
	const timer = setInterval(() => this.refresh(), TICK);
	this.cleanup(() => clearInterval(timer));
	for ({label, until, total} of this) {
		const left = Math.max(0, until - Date.now());
		yield (
			<span class="activity">
				{`${label} in ${Math.ceil(left / 1000)}s`}
				<span class="bar">{drain(left, total)}</span>
			</span>
		);
	}
}

const STOPS = [0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1];

/**
 * A linear gradient from `calm`, with a band of `bright` centered at `center`.
 * Positions run from 0 to 1 across the screen; `scale` is the share of that
 * the painted box covers, so boxes of different widths share one band.
 */
export function sweep(
	calm: number[],
	bright: number[],
	band: number,
	center: number,
	scale = 1,
): string {
	const stops = STOPS.map((x) => {
		const near = Math.max(0, 1 - Math.abs(x * scale - center) / band);
		const eased = near * near * (3 - 2 * near);
		const channels = calm.map((low, i) =>
			Math.round(low + (bright[i] - low) * eased));
		return `rgb(${channels.join(", ")}) ${x * 100}%`;
	});
	return `linear-gradient(90deg, ${stops.join(", ")})`;
}

const CALM = [49, 135, 152];
const BRIGHT = [109, 197, 213];
const BAND = 0.3;
const SWEEP = 1600;
const GLOW_TICK = 50;

/** A bright band at `phase` of its way across, as a background gradient. */
export function glow(phase: number): string {
	const center = phase * (1 + 2 * BAND) - BAND;
	return `background-image: ${sweep(CALM, BRIGHT, BAND, center)}`;
}

export interface GlowProps {
	class: string;
	busy: boolean;
	children?: Children;
}

/** A bar whose background a bright band crosses for as long as it's busy. */
export function *Glow(
	this: Context<GlowProps>,
	props: GlowProps,
): Generator<Element> {
	let started = 0;
	let timer: ReturnType<typeof setInterval> | undefined;
	this.cleanup(() => clearInterval(timer));
	for (props of this) {
		if (props.busy) {
			started ||= Date.now();
			timer ??= setInterval(() => this.refresh(), GLOW_TICK);
		} else {
			clearInterval(timer);
			timer = undefined;
			started = 0;
		}

		yield (
			<div
				class={props.class}
				style={props.busy
					? glow(((Date.now() - started) % SWEEP) / SWEEP)
					: undefined}
			>
				{props.children}
			</div>
		);
	}
}
