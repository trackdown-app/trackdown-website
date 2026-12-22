import { m } from "@/paraglide/messages";
import { GuessList } from "@/components/game/guess-list";
import { exampleGuesses } from "@/components/how-to-play/example-guess";

const exampleStations = [{ code: "mt", name: "Maastricht" }];

/**
 * One guess drawn as the game draws it, through the game's own guess list,
 * with a caption that reads the line. The list carries the trip in words for
 * a screen reader, as on the game page.
 */
export function ExampleTrip() {
    return (
        <figure className="flex flex-col gap-4">
            <GuessList
                network="nl"
                guesses={exampleGuesses}
                stations={exampleStations}
            />
            <figcaption className="max-w-[36em] text-[15px] leading-[1.4] text-muted-foreground">
                {m["howToPlay.exampleCaption"]()}
            </figcaption>
        </figure>
    );
}
