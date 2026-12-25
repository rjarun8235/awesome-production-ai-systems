// Scoring for the decision wizard. Questions and points come from docs/00-decision-matrix.md.

export const PLAIN_CODE = "Plain code";

export const OPTION_DETAILS = {
  [PLAIN_CODE]: { cost: ["Plain code, no model"], exit: PLAIN_CODE, guide: null, verb: "Write plain code. You do not need a model" },
  Prompting: { cost: ["Prompt, small model", "Prompt, mid-size model"], exit: "Prompting", guide: "09-latency-and-cost-engineering", verb: "Start with a prompt" },
  "Fixed workflow": { cost: ["Fixed workflow, three model calls"], exit: "Fixed workflow", guide: "02-agentic-workflows", verb: "Start with a fixed workflow" },
  RAG: { cost: ["RAG with reranker"], exit: "RAG", guide: "01-production-rag", verb: "Start with RAG" },
  "Fine-tuning": { cost: ["Fine-tuned small model"], exit: "Any", guide: "08-data-flywheels", verb: "Start with fine-tuning" },
  "Single agent": { cost: ["Tool agent, 8 steps"], exit: "Single agent", guide: "02-agentic-workflows", verb: "Start with a single agent" },
  "Multi-agent": { cost: ["Multi-agent, one lead and three workers"], exit: "Any", guide: "03-multi-agent-orchestration", verb: "Start with multi-agent" },
};

// The worked examples from the decision matrix, as indexes of the questions answered with yes.
export const EXAMPLES = [
  { name: "Internal policy assistant", yes: [1, 2], expect: "RAG" },
  { name: "Ticket routing", yes: [3, 4, 8], expect: "Fine-tuning" },
  { name: "Refund assistant", yes: [1, 6], expect: "Single agent" },
  { name: "Market research brief", yes: [1, 2, 6, 7], expect: "Multi-agent" },
  { name: "Contract intake", yes: [5], expect: "Fixed workflow" },
  { name: "Invoice total check", yes: [0], expect: PLAIN_CODE },
];

export const RULES_QUESTION = 0; // yes ends the wizard: no model needed
export const NO_EVAL_QUESTION = 9;

/** answers: one of true, false or null per question. */
export function score(decision, answers) {
  const totals = decision.options.map((name, col) => ({
    name,
    col,
    points: decision.questions.reduce((sum, q, i) => sum + (answers[i] ? q.points[col] : 0), 0),
  }));
  // Sort is stable, so a tie goes to the simpler option, which is listed first.
  const ranked = [...totals].sort((a, b) => b.points - a.points);
  const rules = answers[RULES_QUESTION] === true;
  const best = rules ? { name: PLAIN_CODE, col: -1, points: 0 } : ranked[0];
  const reasons = decision.questions
    .map((q, i) => ({ text: q.text, points: answers[i] && !rules ? q.points[best.col] : 0 }))
    .filter((r) => r.points !== 0)
    .sort((a, b) => b.points - a.points);
  return {
    rules,
    totals,
    best,
    reasons,
    tiedWith: rules ? [] : ranked.slice(1).filter((o) => o.points === best.points).map((o) => o.name),
    answered: answers.filter((a) => a !== null).length,
    noEval: !rules && answers[NO_EVAL_QUESTION] === true,
  };
}
