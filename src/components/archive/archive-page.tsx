import { m } from "@/paraglide/messages";
import { cn } from "@/lib/utils";
import { PageHero } from "@/components/layout/page-hero";
import { shellContainer } from "@/components/layout/shell-container";
import { ArchivePuzzleRow } from "@/components/archive/archive-puzzle-row";
import type { NetworkId } from "@/lib/data/networks";
import { gameStore } from "@/lib/game/game-store";
import type { GameStore } from "@/lib/game/game-store";
import type { ArchivedPuzzle } from "@/lib/game/schemas";

type ArchivePageProps = {
    network: NetworkId;
    /** Every puzzle up to today's, oldest first: the `puzzleArchive` operation's answer. */
    puzzles: readonly ArchivedPuzzle[];
    /** Today's date, `YYYY-MM-DD`, in Europe/Amsterdam. */
    today: string;
    /** Where games are kept; the page's `localStorage` store unless a test hands its own. */
    store?: GameStore;
};

/**
 * The archive (docs/archive.md): every puzzle so far, newest first, each with
 * the player's result on this device and a link that plays it, on the guess
 * list's hairlines.
 */
export function ArchivePage({
    network,
    puzzles,
    today,
    store = gameStore,
}: ArchivePageProps) {
    const newestFirst = [...puzzles].reverse();

    return (
        <main>
            <PageHero title={m["archive.title"]()} lead={m["archive.lead"]()} />
            <div className={cn(shellContainer, "py-12")}>
                {newestFirst.length > 0 ? (
                    <ol
                        aria-label={m["archive.label"]()}
                        className="border-t border-rule"
                    >
                        {newestFirst.map((puzzle) => (
                            <ArchivePuzzleRow
                                key={puzzle.number}
                                network={network}
                                puzzle={puzzle}
                                isToday={puzzle.date === today}
                                store={store}
                            />
                        ))}
                    </ol>
                ) : (
                    <p className="text-base">{m["archive.empty"]()}</p>
                )}
            </div>
        </main>
    );
}
