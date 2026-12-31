/**
 * Cursor was renamed Grok Build. Run records, the runner id and the Open target keep the old
 * name (docs/cursor.md), so the dashboard translates it wherever a person reads a tool's name.
 */
const SHOWN: Record<string, string> = { cursor: 'grok', 'cursor-agent': 'grok' };

/** The name to show for a recorded tool name; every name but the renamed tool's comes back as written. */
export const shownToolName = (recorded: string): string => SHOWN[recorded.toLowerCase()] ?? recorded;
