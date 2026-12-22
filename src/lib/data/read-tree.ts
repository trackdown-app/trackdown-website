import { readdir, readFile } from "node:fs/promises";
import { join, relative, sep } from "node:path";
import type { TreeFile } from "@/lib/data/find-data-leaks";

/**
 * Reads every file under `dir`, at any depth, with its path relative to `dir`
 * in forward slashes. Sorted, since the file system lists them in any order.
 * For the build guard (`scripts/check-build-output.ts`).
 */
export async function readTree(dir: string): Promise<TreeFile[]> {
    const entries = await readdir(dir, { recursive: true, withFileTypes: true });
    const paths = entries
        .filter((entry) => entry.isFile())
        .map((entry) => join(entry.parentPath, entry.name))
        .sort();
    return Promise.all(
        paths.map(async (path) => ({
            path: relative(dir, path).split(sep).join("/"),
            content: await readFile(path),
        })),
    );
}
