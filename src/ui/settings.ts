// Settings of the play screen, kept in the browser between visits.
const KEY = "eldorado-settings";
const DEFAULTS = {
  // Milliseconds between two bot actions.
  botDelay: 350,
  // Ask before a turn ends while cards are still in the hand.
  confirmEnd: false,
  // The saved game that was open last, reopened on the next visit.
  lastGame: "",
};

export const settings = load();

// Stores the current settings. A browser that blocks storage keeps them for this visit only.
export function saveSettings(): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(settings));
  } catch {
    return;
  }
}

function load(): typeof DEFAULTS {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? "{}") as Partial<typeof DEFAULTS>;

    return { ...DEFAULTS, ...saved };
  } catch {
    return { ...DEFAULTS };
  }
}
