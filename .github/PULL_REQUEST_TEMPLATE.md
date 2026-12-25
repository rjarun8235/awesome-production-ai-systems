## What changed and why

<!-- One or two sentences. Link the proposal issue if this is a new pattern. -->

## Type

- [ ] Corrected number or source
- [ ] Failure mode or postmortem
- [ ] New pattern
- [ ] Blueprint code
- [ ] Site or tooling

## Checklist

- [ ] Every number is labelled as cited (with a link), measured (with a command), simulated (with a command), derived (with the arithmetic) or a planning estimate (with its assumption)
- [ ] `ruff check .`, `ruff format --check .` and `pytest` pass with no API keys set
- [ ] `python .github/scripts/check_docs.py` passes
- [ ] If you changed a diagram, a guide or the site: `npm run validate:mermaid`, `npm test` and `npm run build` pass in `site/`
- [ ] No confidential details, credentials or identifiable customers
- [ ] I have disclosed any commercial interest in products I mention

## How a reviewer can verify the main claim

<!-- A command, a link to the exact passage, or a trace. -->
