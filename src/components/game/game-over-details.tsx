import { m } from "@/paraglide/messages";
import { GuessList } from "@/components/game/guess-list";
import { SharePreview } from "@/components/game/share-preview";
import { StatisticsRecord } from "@/components/game/statistics-record";
import type { GameStore } from "@/lib/game/game-store";
import { networkName } from "@/lib/game/network-name";
import type { GuessableStation } from "@/lib/game/schemas";
import { useFinishedGame } from "@/lib/game/use-finished-game";
import type { FinishedGame } from "@/lib/game/use-finished-game";

type GameOverDetailsProps = FinishedGame & {
    /** The network's stations, to name the guesses and their changes. */
    stations: readonly Pick<GuessableStation, "code" | "name">[];
    /** The guess that ended the game, when it was made on this page. */
    enteringGuess?: string | undefined;
    /** Where the games are kept, for the record; the page's store unless a test hands its own. */
    store?: GameStore | undefined;
};

/**
 * The finished game below the hero (docs/game.md#solved-and-missed): "How you
 * got there", every guess with every change named, then the player's record
 * (docs/statistics.md) beside "What you'll share" (docs/share.md).
 */
export function GameOverDetails({
    puzzle,
    guesses,
    status,
    stations,
    enteringGuess,
    store,
}: GameOverDetailsProps) {
    const { share, reveal } = useFinishedGame({ puzzle, guesses, status });
    return (
        <div className="flex flex-col gap-16">
            {reveal.data != null && (
                <GuessList
                    network={puzzle.network}
                    guesses={reveal.data.guesses}
                    stations={stations}
                    enteringGuess={enteringGuess}
                    revealed
                />
            )}
            <div className="flex flex-wrap items-start gap-12">
                <section
                    aria-labelledby="statistics-title"
                    className="flex min-w-0 flex-[1_1_420px] flex-col gap-7"
                >
                    <h2
                        id="statistics-title"
                        className="font-condensed text-[40px] leading-none font-extrabold"
                    >
                        {m["statistics.title"]({
                            network: networkName(puzzle.network),
                        })}
                    </h2>
                    <StatisticsRecord network={puzzle.network} store={store} />
                </section>
                <div className="flex min-w-0 flex-[1_1_340px] flex-col">
                    <SharePreview text={share} />
                </div>
            </div>
        </div>
    );
}
