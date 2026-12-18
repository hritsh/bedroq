// Branding for the phone side: the name, the words you call it by and its app ID. The watch
// side's name and colours are in src/c/brand.h, the art in resources/images (sprite_*.png,
// menu_icon*.png), and the store name and UUID in package.json. A rebrand only touches those.

module.exports = {
  name: 'Bedroq',
  // Prefix for timeline pin IDs and plugin operation IDs, and the log tag.
  id: 'bedroq',
  // This app's UUID; must match "uuid" in package.json. Used to leave this app out of
  // "open ..." matches.
  uuid: 'b3f366ec-4a7e-4fca-b5cd-6a3d98dc52e1',
  // What you call it, as a regex alternation (lower case). Dropped from the start of what you say,
  // so "hey Bucky, set a timer" works. Dictation spells it a few ways.
  wake: 'bedroq|bedrock|bed rock|bedrok|bedrocks',
  // Extra spoken names for agent plugins, keyed by a word in the plugin's name,
  // like { muse: ['my assistant'] }. "Tell <name> ..." then goes to that agent.
  agentAliases: {},
  // The watch's own colours (THEME_BG and THEME_FG in brand.h) as GColor8 argb bytes,
  // for the settings page's preview.
  colors: { bg: 192, clock: 240 }
};
