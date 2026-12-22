/** A movement: from 0 to 1 over `duration` ms, `delay` ms after it is added. */
export type Tween = {
    duration: number;
    delay?: number;
    ease?: (progress: number) => number;
    /** Puts the part where it is at `progress`, eased; 0 at once, 1 at the end. */
    update: (progress: number) => void;
};

/** Like a train pulling away and braking. */
export function easeInOut(progress: number): number {
    return (1 - Math.cos(Math.PI * progress)) / 2;
}

export function easeOut(progress: number): number {
    return 1 - (1 - progress) ** 3;
}

export function easeIn(progress: number): number {
    return progress ** 3;
}

/** Overshoots a little and settles, as a part popping into place. */
export function easeBack(progress: number): number {
    const overshoot = 1.7;
    const left = progress - 1;
    return 1 + (overshoot + 1) * left ** 3 + overshoot * left ** 2;
}

/** Falls, bounces once, low, and lies still. */
export function easeDrop(progress: number): number {
    const landing = 0.62;
    if (progress < landing) {
        return (progress / landing) ** 2;
    }
    const bounce = (progress - landing) / (1 - landing);
    return 1 - 0.07 * 4 * bounce * (1 - bounce);
}

/**
 * The movements playing now. The scene draws only while one is running, so a
 * railway at rest costs nothing. With `still`, a movement goes straight to
 * its end, for a visitor who asks for less motion.
 */
export function createTimeline() {
    let running: { tween: Tween; startsAt: number | null }[] = [];
    let still = false;

    function finish(tween: Tween) {
        tween.update((tween.ease ?? easeInOut)(1));
    }

    /** Puts everything that is moving at its end, now. */
    function finishAll() {
        const current = running;
        running = [];
        for (const { tween } of current) {
            finish(tween);
        }
    }

    return {
        add(tween: Tween) {
            if (still) {
                finish(tween);
                return;
            }
            tween.update(0);
            running.push({ tween, startsAt: null });
        },
        /** Moves every part on to `now`; whether any is still moving. */
        advance(now: number): boolean {
            // An update may add a movement of its own.
            const current = running;
            running = [];
            const unfinished = current.flatMap(({ tween, ...entry }) => {
                const startsAt = entry.startsAt ?? now + (tween.delay ?? 0);
                const progress = Math.min(
                    1,
                    Math.max(0, (now - startsAt) / tween.duration),
                );
                if (progress > 0) {
                    tween.update((tween.ease ?? easeInOut)(progress));
                }
                return progress < 1 ? [{ tween, startsAt }] : [];
            });
            running = [...unfinished, ...running];
            return running.length > 0;
        },
        finishAll,
        setStill(value: boolean) {
            still = value;
            if (value) {
                finishAll();
            }
        },
    };
}
