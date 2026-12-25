# Pattern Explorer

The static site behind [the hosted explorer](https://rjarun8235.github.io/awesome-production-ai-systems/). Vite, React, Tailwind and three.js, no backend.

```bash
npm ci
npm run dev                # local server
npm test                   # content, 3D scenes, search, wizard, parity with the Python simulator
npm run validate:mermaid   # parse every diagram in the repo
npm run build              # static files in dist/
```

You need Node 20.19 or newer.

## Where the content comes from

`scripts/build-content.mjs` reads the repo and writes JSON to `src/generated/` before every build. To change what the site says, edit the source:

| On the site | Edit this |
|---|---|
| Guides, failure modes, checklists, interview traps | `docs/NN-*/README.md` |
| Card text: problem and lever | The Master Index in the root `README.md` |
| Wizard questions, points, costs, exit criteria | `docs/00-decision-matrix.md` |
| Postmortems | `docs/12-postmortems-and-antipatterns/postmortems.md` |
| 3D models: pieces, roads, steps and captions | `src/scenes.js` |
| Start paths on the home page | `src/lib/paths.js` |
| Prices | `blueprints/05_cost_latency_simulator/data/pricing.json` |
| Workload presets and latency assumptions | `blueprints/05_cost_latency_simulator/data/workloads.json` |

`src/lib/costModel.js` is a port of the Python cost model. If you change one, change the other, run `python main.py fixtures` in blueprint 05, and let `npm test` prove they agree.

## How the 3D models work

A scene in `src/scenes.js` is a list of pieces on a grid, the roads between them, and the steps a request takes. `src/three/stage.js` draws it, and `src/three/kinds.js` holds the shapes. The engine loads only when a page needs it.

- **Numbers stay in the documents.** A step can name a row in the guide's budget table, and the clock reads that row. `npm test` fails if a caption contains a figure that the documents do not.
- **Every broken run is a real failure mode.** It must match a row in the guide's failure table.
- **3D is never the only way in.** Labels are HTML buttons. Without WebGL the same scene is drawn flat, and every run can be read as text.
