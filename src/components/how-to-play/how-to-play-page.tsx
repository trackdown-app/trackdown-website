import { Link } from "@tanstack/react-router";
import { m } from "@/paraglide/messages";
import { buttonVariants } from "@/components/ui/button";
import { GameLegend } from "@/components/game/game-legend";
import { ExampleTrip } from "@/components/how-to-play/example-trip";
import { exampleGuesses } from "@/components/how-to-play/example-guess";
import { heroActions, heroRailway, heroTitle } from "@/components/game/hero-layout";
import { RailwayStage } from "@/components/railway/railway-stage";
import { RailwayView } from "@/components/railway/railway-view";

const sectionTitle =
    "font-condensed text-[40px] leading-none font-extrabold sm:text-[48px]";

const rule = "flex items-baseline gap-3.5";
const ruleNumber =
    "w-5 flex-none font-condensed text-[32px] leading-none font-extrabold";
const ruleText = "text-xl leading-[1.35] font-medium";

/**
 * How to play (docs/how-to-play.md): the three rules in the hero beside the
 * railway running the example trip, then the same trip as the guess list
 * draws it, the line legend and the way to today's puzzle.
 */
export function HowToPlayPage() {
    return (
        <RailwayStage
            railway={
                <RailwayView
                    network="nl"
                    // The example is no puzzle's; numbers start at 1.
                    number={0}
                    guesses={exampleGuesses}
                    status="playing"
                    className={heroRailway}
                />
            }
            hero={
                <>
                    <div className={heroTitle}>
                        <h1 className="max-w-[7em] font-condensed text-[clamp(52px,8vw,104px)] leading-[0.88] font-extrabold tracking-[-0.015em]">
                            {m["howToPlay.title"]()}
                        </h1>
                    </div>
                    <div className={heroActions}>
                        <ol className="flex flex-col gap-4 lg:max-w-[400px]">
                            <li className={rule}>
                                <span className={ruleNumber}>1</span>
                                <span className={ruleText}>
                                    {m["howToPlay.rule1"]()}
                                </span>
                            </li>
                            <li className={rule}>
                                <span className={ruleNumber}>2</span>
                                <span className={ruleText}>
                                    {m["howToPlay.rule2"]()}
                                </span>
                            </li>
                            <li className={rule}>
                                <span className={ruleNumber}>3</span>
                                <span className={ruleText}>
                                    {m["howToPlay.rule3"]()}
                                </span>
                            </li>
                        </ol>
                    </div>
                </>
            }
        >
            <div className="flex flex-col gap-14">
                <section
                    aria-labelledby="how-to-play-example"
                    className="flex flex-col gap-5"
                >
                    <h2 id="how-to-play-example" className={sectionTitle}>
                        {m["howToPlay.exampleTitle"]()}
                    </h2>
                    <ExampleTrip />
                </section>
                <section
                    aria-labelledby="how-to-play-legend"
                    className="flex flex-col gap-5"
                >
                    <h2 id="how-to-play-legend" className={sectionTitle}>
                        {m["howToPlay.legendTitle"]()}
                    </h2>
                    <div className="text-base">
                        <GameLegend />
                    </div>
                </section>
                <div>
                    <Link to="/" className={buttonVariants({ size: "lg" })}>
                        {m["howToPlay.play"]()}
                    </Link>
                </div>
            </div>
        </RailwayStage>
    );
}
