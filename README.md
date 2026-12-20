# Assistant orb (iPhone)

A hands-free voice assistant for a real estate agent: an animated orb that listens, answers out loud, and reaches Outlook email and calendar, Microsoft To Do, Follow Up Boss and a Facebook Page.

- **Voice:** Safari's built-in speech recognition and speech voice. Tap the orb once, then talk. Say "stop" or "goodbye" to end.
- **Brain:** Claude (`claude-opus-5-5`) through the Anthropic API.
- **Apps:** Zapier, reached through Claude's MCP connector. Claude never gets Zapier directly: it calls the tools in `src/main.js`, and the page runs each one as a single Zapier action.
- **Approval rule:** an email is sent only after the draft is read aloud and the next thing said is "send it". A Facebook post needs "post it". The page checks this, not the AI.

## Setup on the phone

The first time the page opens it asks for:

1. A Claude API key (console.anthropic.com). Set a monthly spend limit there.
2. The Zapier MCP server URL (mcp.zapier.com, connect options for API use), plus a token if Zapier shows one.

They are stored only in that phone's browser storage, never in this repository. To change them, open the page with `#setup` at the end of the address.

## Build

```
npm install
npm run build
```

`docs/` is the built site (served by GitHub Pages): `docs/app.js` bundles `src/main.js`, `src/orb.js` and the Anthropic SDK.
