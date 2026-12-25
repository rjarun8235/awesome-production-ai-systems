# Pattern Explorer

The static site behind [the hosted explorer](https://rjarun8235.github.io/awesome-production-ai-systems/). Vite, React and Tailwind, no backend.

```bash
npm ci
npm run dev                # local server
npm test                   # content checks, search, wizard, parity with the Python simulator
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
| Prices | `blueprints/05_cost_latency_simulator/data/pricing.json` |
| Workload presets and latency assumptions | `blueprints/05_cost_latency_simulator/data/workloads.json` |

`src/lib/costModel.js` is a port of the Python cost model. If you change one, change the other, run `python main.py fixtures` in blueprint 05, and let `npm test` prove they agree.
