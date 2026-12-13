/**
 * @fileoverview Vitest global setup. Runs once in the main process, before any test worker is forked.
 */

/**
 * Pins the process timezone to the one the committed snapshots were recorded in (CET/CEST),
 * so date/time output (luxon, Date) is identical on every machine, whatever its TZ is.
 * Workers inherit process.env, so this must be set before they are spawned.
 */
export default function setup() {
    process.env.TZ = 'Europe/Paris';
}
