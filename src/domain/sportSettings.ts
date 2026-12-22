// Optional settings from the local development adapter. Public builds have no personal defaults.
const tag = typeof document !== 'undefined' ? document.querySelector('meta[name="training-settings"]') : null;
const settings: { sport?: string; aliases?: string[]; targetKey?: string } = JSON.parse(decodeURIComponent(tag?.getAttribute('content') ?? '{}'));
const aliases = (settings.aliases ?? []).filter(s => /^[a-z ]{2,30}$/i.test(s));
export const extraSport = aliases.length ? new RegExp('\\b(' + aliases.join('|') + ')\\b', 'i') : /(?!)/;
export const sportName = settings.sport || 'Sport';
export const targetKey = settings.targetKey || 'sportPerWeek';
