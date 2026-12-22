import { useEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties } from "react";
import crateDay from "@/assets/railway/crate-day.webp";
import crateNight from "@/assets/railway/crate-night.webp";
import stationDay from "@/assets/railway/station-day.webp";
import stationNight from "@/assets/railway/station-night.webp";
import { cn } from "@/lib/utils";
import type { NetworkId } from "@/lib/data/networks";
import type { GameStatus } from "@/lib/game/game-state";
import type { ListedGuess } from "@/lib/game/trip-line";
import { railwayState } from "@/lib/railway/railway-state";
import { startRailway } from "@/lib/railway/start-railway";

/** The still pictures `.railway-still` (`src/styles.css`) picks from by theme. */
type Still = CSSProperties & Record<"--railway-day" | "--railway-night", string>;

const crateStill: Still = {
    "--railway-day": `url("${crateDay}")`,
    "--railway-night": `url("${crateNight}")`,
};
const stationStill: Still = {
    "--railway-day": `url("${stationDay}")`,
    "--railway-night": `url("${stationNight}")`,
};

type RailwayViewProps = {
    /** The network played, whose board scale the tracks use. */
    network: NetworkId;
    /** The puzzle's number: another puzzle's guesses are not played again. */
    number: number;
    /** The guesses so far, oldest first, as the guess list gets them. */
    guesses: readonly ListedGuess[];
    status: GameStatus;
    /** The box the railway fills. */
    className?: string;
};

/**
 * The model railway (docs/railway.md): each guess's trip as a train on its
 * own track, running into the crate over the mystery station. Drawn only,
 * and hidden from screen readers: the guess list and the live region say the
 * same in words. Where the browser cannot draw it, a still picture takes its
 * place. shadcn/ui has nothing like it.
 */
export function RailwayView({
    network,
    number,
    guesses,
    status,
    className,
}: RailwayViewProps) {
    const hostRef = useRef<HTMLDivElement>(null);
    const [failed, setFailed] = useState(false);
    const state = useMemo(
        () => railwayState(network, number, guesses, status),
        [network, number, guesses, status],
    );
    const stateRef = useRef(state);
    const railwayRef = useRef<ReturnType<typeof startRailway> | null>(null);

    useEffect(() => {
        stateRef.current = state;
        railwayRef.current?.setState(state);
    }, [state]);

    useEffect(() => {
        const host = hostRef.current;
        if (host == null) {
            return;
        }
        const railway = startRailway(host, stateRef.current, {
            onReady: () => {
                host.dataset["railway"] = "ready";
            },
            onFailed: () => {
                setFailed(true);
            },
        });
        railwayRef.current = railway;
        return () => {
            railwayRef.current = null;
            railway.stop();
        };
    }, []);

    return (
        <div
            ref={hostRef}
            aria-hidden="true"
            style={failed ? (state.open ? stationStill : crateStill) : undefined}
            className={cn(
                "pointer-events-none overflow-hidden",
                failed && "railway-still",
                className,
            )}
        />
    );
}
