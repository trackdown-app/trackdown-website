import { createServerFn } from "@tanstack/react-start";
import { revealGuardMiddleware } from "@/lib/api/server-fn-guard";
import { revealAnswer } from "@/lib/game/reveal";
import { revealInputSchema } from "@/lib/game/schemas";
import { serviceContext } from "@/lib/game/service-context";

/**
 * The `reveal` operation for the web; `POST /api/v1/{network}/puzzles/{n}/reveal`
 * is the same for iOS. A `POST`, so a component calls it through a
 * `useMutation` (docs/data-loading.md). It shares the REST route's rate limits
 * per IP (docs/api.md#rate-limit), checked in middleware before validation.
 */
export const revealAnswerFn = createServerFn({ method: "POST" })
    .middleware([revealGuardMiddleware])
    .validator(revealInputSchema)
    .handler(({ data }) => revealAnswer(data, serviceContext));
