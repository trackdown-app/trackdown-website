import { useMemo, useSyncExternalStore } from "react";
import type { TestDevice } from "@/lib/admin/compose-fields";
import { gameStore } from "@/lib/game/game-store";
import type { GameStore } from "@/lib/game/game-store";
import { apnsEnvironmentSchema } from "@/lib/push/device-schemas";
import { z } from "@/lib/zod";

/** Where this browser keeps the device test notifications go to. */
export const testDeviceKey = "trackdown:admin:test-device:v1";

const testDeviceSchema = z.object({
    token: z.string().max(200),
    environment: apnsEnvironmentSchema,
});

function parseTestDevice(raw: string | null): TestDevice {
    let kept: unknown = null;
    try {
        kept = JSON.parse(raw ?? "null");
    } catch {
        // Damaged: start again.
    }
    const device = testDeviceSchema.safeParse(kept);
    return device.success ? device.data : { token: "", environment: "production" };
}

/**
 * The saved test device and how to change it (docs/admin.md#test-send). Kept
 * in this browser's `localStorage`, never on the server: the token reaches
 * one maintainer's own phone.
 */
export function useTestDevice(
    store: GameStore = gameStore,
): [TestDevice, (device: TestDevice) => void] {
    const raw = useSyncExternalStore(
        store.subscribe,
        () => store.read(testDeviceKey),
        () => null,
    );
    const device = useMemo(() => parseTestDevice(raw), [raw]);
    return [
        device,
        (changed) => {
            store.write(testDeviceKey, JSON.stringify(changed));
        },
    ];
}
